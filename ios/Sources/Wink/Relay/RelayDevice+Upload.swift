import Foundation
import WinkProtocol
import WinkSealed

/// How a file is uploaded, part by part (docs/SEALED-FORMAT.md#uploading).
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// An upload under way.
    ///
    /// It is on disk, so that after a restart it goes on from the last part that is up.
    struct Upload: Codable {
        private static let recordFile = "parts.json"
        /// Where the sealed bytes of a file are.
        static let sealedFile = "ciphertext"
        /// The sizes that parts may have.
        ///
        /// A file goes in parts of the smallest one, or whole in one that is larger.
        static let partSizes = 5 * 1024 * 1024...64 * 1024 * 1024

        let file: Instruction.Attachment.File
        /// What was answered to each part that is up.
        var tags: [String]
        let partSize: Int
        let declaration: Declaration
    }

    /// What Wink Cloud is asked to take a new file.
    private struct Reservation: Encodable {
        let declaration: Declaration

        private enum CodingKeys: String, CodingKey { case singlePut }

        func encode(to encoder: Encoder) throws {
            try declaration.encode(to: encoder)
            var container = encoder.container(keyedBy: CodingKeys.self)
            // This device can send a whole file in one request.
            try container.encode(true, forKey: .singlePut)
        }
    }

    /// A file did not get there: it was too slow, or its storage failed.
    ///
    /// It says nothing of Wink Cloud, so the others go meanwhile.
    private struct FileNotUploaded: Error {}
}

// MARK: - On disk

@available(iOS 26, macOS 26, *)
extension RelayDevice.Upload {
    var partCount: Int { (file.size + partSize - 1) / partSize }
    var hasAllParts: Bool { tags.count == partCount }

    /// Returns the upload that is noted in a folder, if there is one.
    static func saved(in folder: URL) throws -> Self? {
        let record = folder.appendingPathComponent(recordFile)
        guard FileManager.default.fileExists(atPath: record.path) else { return nil }
        let data = try Data(contentsOf: record)
        guard let upload = try? JSONDecoder().decode(Self.self, from: data) else { throw WinkMedia.invalid }
        return upload
    }

    func save(in folder: URL) throws {
        try JSONEncoder().encode(self).write(to: folder.appendingPathComponent(Self.recordFile), options: .winkAtomic)
    }

    /// Forgets the upload of a folder, so that the file begins again.
    static func forget(in folder: URL) throws {
        try FileManager.default.removeItem(at: folder.appendingPathComponent(recordFile))
    }

    /// Checks that it can go on.
    ///
    /// - Throws: The refusal that Wink Cloud would give.
    func validate(for kind: WinkMedia.Kind) throws {
        try declaration.validate(for: kind, sealedBytes: file.size)
        let isWhole = Self.partSizes.contains(partSize) && file.size <= partSize
        guard partSize == Self.partSizes.lowerBound || isWhole, tags.count <= partCount else { throw WinkMedia.invalid }
        guard RelayDevice.canOpen(file, supportsTransfer: true) else { throw WinkMedia.invalid }
    }

    /// Whether the sealed bytes of the file are still in a folder.
    func hasSealedBytes(in folder: URL) throws -> Bool {
        do {
            let attributes = try FileManager.default.attributesOfItem(atPath: folder.appendingPathComponent(Self.sealedFile).path)
            return attributes[.type] as? FileAttributeType == .typeRegular && attributes[.size] as? Int == file.size
        } catch let error as CocoaError where [.fileReadNoSuchFile, .fileNoSuchFile].contains(error.code) {
            return false
        }
    }

    /// Reads a part of the sealed bytes.
    fileprivate func part(_ index: Int, from sealedFile: FileHandle) throws -> Data {
        let start = index * partSize
        let byteCount = min(partSize, file.size - start)
        try sealedFile.seek(toOffset: UInt64(start))
        guard let part = try sealedFile.read(upToCount: byteCount), part.count == byteCount else { throw CocoaError(.fileReadUnknown) }
        return part
    }
}

// MARK: - Uploading

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Uploads a file, or what is left of it.
    ///
    /// - Returns: The file, as the instruction names it.
    /// - Throws: Why it could not be uploaded.
    func upload(_ prepared: PreparedUpload) async throws -> Instruction.Attachment.File {
        try checkCanGoOn()
        var (upload, plan) = try await begin(prepared)
        try checkIsOpened(upload.file)
        if !upload.hasAllParts { try await putParts(of: &upload, to: plan, in: prepared.folder) }
        try checkCanGoOn()
        let tags = try RelayRequest.Body.fields(["etags": upload.tags])
        _ = try await ask("/complete", .post, tags, about: upload, in: prepared.folder, as: RelayAnswer.Done.self)
        return upload.file
    }

    /// Returns an upload, and where its parts go unless all of them are up.
    private func begin(_ prepared: PreparedUpload) async throws -> (Upload, RelayAnswer.Upload?) {
        guard let upload = prepared.resumed else { return try await reserve(prepared) }
        try checkIsOpened(upload.file)
        guard !upload.hasAllParts else { return (upload, nil) }
        return (upload, try await ask("/upload", about: upload, in: prepared.folder))
    }

    /// Asks Wink Cloud to take a file, and seals it.
    private func reserve(_ prepared: PreparedUpload) async throws -> (Upload, RelayAnswer.Upload?) {
        // The presence may have grown old while the file was prepared.
        guard prepared.media?.marker == nil || state.supportsWinkTransfer else { throw AwaitingPresence() }
        let declaration = prepared.declaration
        let plan: RelayAnswer.Upload = try await request("/files", .post, .fields(Reservation(declaration: declaration)))
        guard let id = plan.id, let partSize = plan.partSize, Upload.partSizes.contains(partSize) else {
            throw URLError(.badServerResponse)
        }
        _ = try Data(relayHex: id)
        try Task.checkCancellation()
        let sealed = try SealedFile.seal(
            source: prepared.source,
            size: SealedFile.plainByteCount(ofSealed: declaration.size),
            scratch: prepared.folder.appendingPathComponent(Upload.sealedFile)
        )
        let file = prepared.file(id: id, key: sealed.key.relayHex, sha256: sealed.sha256.relayHex)
        let upload = Upload(file: file, tags: [], partSize: partSize, declaration: declaration)
        try upload.save(in: prepared.folder)
        return (upload, plan)
    }

    /// Checks that the computer still opens a file as it was packed.
    private func checkIsOpened(_ file: Instruction.Attachment.File) throws {
        guard Self.canOpen(file, supportsTransfer: state.supportsWinkTransfer) else { throw URLError(.resourceUnavailable) }
    }

    /// Asks something about an upload.
    ///
    /// One that Wink Cloud no longer has is forgotten, so that the file begins again.
    private func ask<Answer: Decodable>(
        _ path: String,
        _ method: RelayRequest.Method = .get,
        _ body: RelayRequest.Body? = nil,
        about upload: Upload,
        in folder: URL,
        as answer: Answer.Type = Answer.self
    ) async throws -> Answer {
        do {
            return try await request("/files/" + upload.file.id + path, method, body)
        } catch let failure as RelayFailure where failure.status == 404 {
            try Upload.forget(in: folder)
            throw URLError(.resourceUnavailable)
        }
    }
}

// MARK: - The parts

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Uploads the parts that are left, and notes each one.
    private func putParts(of upload: inout Upload, to plan: RelayAnswer.Upload?, in folder: URL) async throws {
        guard let plan, let addresses = plan.parts, plan.partSize == upload.partSize, addresses.count == upload.partCount else {
            throw URLError(.badServerResponse)
        }
        let sealedFile = try FileHandle(forReadingFrom: folder.appendingPathComponent(Upload.sealedFile))
        defer { try? sealedFile.close() }
        for index in upload.tags.count..<upload.partCount {
            let url = try partURL(addresses[index])
            let part = try upload.part(index, from: sealedFile)
            do {
                upload.tags.append(try await put(part, to: url, allowedOrigins: plan.backgroundUploadOrigins))
            } catch let failure as RelayFailure where failure.isAccountBlock {
                // Both the foreground PUT and the system uploader run outside exchange().
                await block(for: failure.code, until: failure.retryAt)
                throw failure
            } catch is URLError where isActive && !state.revoked && !Task.isCancelled {
                throw FileNotUploaded()
            }
            try upload.save(in: folder)
        }
    }

    /// Reads where a part goes.
    ///
    /// It is always encrypted on its way, unless Wink Cloud itself is not, as in a test.
    private func partURL(_ address: String) throws -> URL {
        guard let url = URL(string: address), url.user == nil, url.password == nil else { throw URLError(.badURL) }
        guard url.scheme == "https" || RelayOrigin.canonical(address) == state.origin else { throw URLError(.badURL) }
        return url
    }

    /// Uploads a part, and returns what it is known by.
    ///
    /// While the app is not on the screen, it may only go to Wink Cloud or to one of `allowedOrigins`.
    private func put(_ part: Data, to url: URL, allowedOrigins: [String]?) async throws -> String {
        try checkCanGoOn()
        #if os(iOS)
        if Self.canEndInBackground(url, origin: state.origin, allowedOrigins: allowedOrigins) {
            return try await RelayPartUploader.shared.put(part, to: url, origin: state.origin)
        }
        #endif
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.httpBody = part
        let (body, response) = try await session.data(for: request)
        return try RelayPartUploader.tag(in: response, body: body, url: url, origin: state.origin)
    }

    /// Whether a part may go in a session of the system, which can end it after the person leaves the app.
    ///
    /// Such a session follows redirections by itself, so it only goes to Wink Cloud or to where Wink Cloud says.
    static func canEndInBackground(_ url: URL, origin: String, allowedOrigins: [String]? = nil) -> Bool {
        guard url.user == nil, url.password == nil, url.fragment == nil, let target = RelayOrigin.canonical(url.absoluteString) else {
            return false
        }
        if target == origin { return true }
        let isEncrypted = origin.hasPrefix("https://") && target.hasPrefix("https://")
        return isEncrypted && allowedOrigins?.contains(target) == true
    }
}
