import Foundation
import WinkProtocol
import WinkSealed

/// How an attachment is made ready to be uploaded: checked, and made smaller when the computer can open the result.
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// What Wink Cloud is told of a file to take it.
    ///
    /// It is kept with the upload.
    struct Declaration: Codable, Equatable, Sendable {
        /// How many bytes it has once it is sealed.
        let size: Int
        let recording: Bool
        let mediaType: WinkMedia.Kind
        let durationMs: Int?
    }

    /// An attachment that is ready to be uploaded.
    struct PreparedUpload {
        /// The bytes to seal: the original, or its smaller version.
        let source: URL
        /// Where they are sealed, and where the upload is noted.
        let folder: URL
        let declaration: Declaration
        /// Its smaller version, unless the original goes.
        let media: WinkMedia?
        /// How it was converted, if it is a video.
        let videoTransfer: WinkMedia.VideoTransfer?
        /// The upload of an earlier attempt, if it goes on.
        let resumed: Upload?

        /// Returns how the instruction names it.
        func file(id: String, key: String, sha256: String) -> Instruction.Attachment.File {
            var file = Instruction.Attachment.File(id: id, key: key, sha256: sha256, size: declaration.size)
            file.transfer = media?.marker
            file.videoTransfer = videoTransfer
            file.sourceSize = media?.originalSize
            return file
        }
    }

    /// An attachment waits, because the computer has not said lately whether it opens what would be sent.
    struct AwaitingPresence: Error {
        /// How long it waits before it is tried again, in seconds.
        static let patience: TimeInterval = 15
    }
}

// MARK: - The declaration

@available(iOS 26, macOS 26, *)
extension RelayDevice.Declaration {
    /// Declares a file, and checks that it is within the limits.
    ///
    /// - Throws: The refusal that Wink Cloud would give.
    init(bytes: Int, mediaType: WinkMedia.Kind, durationMs: Int?) throws {
        size = try Self.sealedSize(ofPlain: bytes, for: mediaType)
        switch mediaType {
        case .audio, .video:
            guard let durationMs, durationMs > 0 else { throw WinkMedia.invalid }
            guard durationMs <= mediaType.maxDurationMs else { throw WinkMedia.tooLong }
        case .screenshot:
            guard durationMs == nil else { throw WinkMedia.invalid }
        }
        recording = mediaType == .video
        self.mediaType = mediaType
        self.durationMs = durationMs
    }

    /// Returns how many bytes a file will have once it is sealed, which is what is limited.
    static func sealedSize(ofPlain byteCount: Int, for mediaType: WinkMedia.Kind) throws -> Int {
        guard byteCount > 0 else { throw WinkMedia.invalid }
        // Checked before it is added to, too.
        guard byteCount <= mediaType.maxBytes else { throw WinkMedia.tooLarge }
        let size = SealedFile.sealedByteCount(ofPlain: byteCount)
        guard size <= mediaType.maxBytes else { throw WinkMedia.tooLarge }
        return size
    }

    /// Checks that it is of a file of this type and size, and that it is still within the limits.
    ///
    /// - Throws: The refusal that Wink Cloud would give.
    func validate(for mediaType: WinkMedia.Kind, sealedBytes: Int) throws {
        guard size == sealedBytes else { throw WinkMedia.invalid }
        guard size <= mediaType.maxBytes else { throw WinkMedia.tooLarge }
        let expected = try Self(bytes: SealedFile.plainByteCount(ofSealed: size), mediaType: mediaType, durationMs: durationMs)
        guard self == expected else { throw WinkMedia.invalid }
    }
}

// MARK: - What the computer opens

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Whether the computer can open the files that an instruction names.
    ///
    /// `supportsTransfer` says whether it opens what Wink Transfer packs.
    static func canOpenFiles(of instruction: Instruction, supportsTransfer: Bool) -> Bool {
        (instruction.attachments ?? []).allSatisfy { attachment in
            attachment.file.map { canOpen($0, supportsTransfer: supportsTransfer) } ?? true
        }
    }

    static func canOpen(_ file: Instruction.Attachment.File, supportsTransfer: Bool) -> Bool {
        guard let marker = file.transfer else { return true }
        return supportsTransfer && marker == WinkMedia.packetMarker
    }
}

// MARK: - Preparing

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// An attachment as the person made it.
    private struct Original {
        let file: URL
        let contentType: String
        let kind: WinkMedia.Kind
        let byteCount: Int
        /// Whether it is of a type that can be made smaller.
        let canBeSmaller: Bool
        /// Whether the computer opens its smaller versions.
        let isSmallerOpened: Bool
        /// How long it lasts, if it was already measured.
        let durationMs: Int?
        /// Where what is made of it goes.
        let folder: URL
    }

    /// Makes an attachment ready, or finds the upload of it that an earlier attempt left half way.
    ///
    /// - Parameters:
    ///   - file: The original.
    ///   - contentType: Its type.
    ///   - folder: Where what is made of it goes.
    ///   - transcodeVideo: What converts a video.
    /// - Returns: What is to be uploaded.
    /// - Throws: ``AwaitingPresence`` when it must wait, or why it cannot be sent.
    func prepareUpload(
        of file: URL,
        contentType: String,
        in folder: URL,
        transcodeVideo: @escaping WinkMedia.TranscodeVideo = WinkMedia.transcodeVideo
    ) async throws -> PreparedUpload {
        try Task.checkCancellation()
        let kind = try WinkMedia.Kind(name: file.lastPathComponent, contentType: contentType)
        if let upload = try resumedUpload(of: file, kind: kind, in: folder) { return upload }

        let original = try await examine(file, contentType: contentType, kind: kind, folder: folder)
        let version = try await smallestVersion(of: original, transcodeVideo: transcodeVideo)
        do {
            return try await check(version, of: original)
        } catch {
            version.media?.cleanup()
            // Converting can add a frame to one that is at the limit, and then the original may still be within it.
            let isTheVersionToBlame = version.media != nil && original.durationMs != nil
            guard isTheVersionToBlame, let failure = error as? RelayFailure, failure.code != WinkMedia.tooLarge.code else { throw error }
            WinkMedia.recordOriginal(.invalidOutput)
            return try await check(version.givingUp(.invalidOutput), of: original)
        }
    }

    /// Looks at an original before anything is made of it.
    private func examine(_ file: URL, contentType: String, kind: WinkMedia.Kind, folder: URL) async throws -> Original {
        let byteCount: Int
        do {
            byteCount = try Self.byteCount(of: file)
        } catch {
            if kind == .video { WinkMedia.recordVideoIO(.input, error: error) }
            throw error
        }
        let canBeSmaller = WinkMedia.supportsPreparation(file, contentType: contentType, bytes: byteCount)
        let isSmallerOpened = state.supportsWinkTransfer
        if canBeSmaller, !isSmallerOpened {
            // It may only be that the last presence is old, and the original must not go for that.
            guard state.hasRecentPresence else { throw AwaitingPresence() }
            WinkMedia.recordOriginal(.incompatible)
        }
        return Original(
            file: file,
            contentType: contentType,
            kind: kind,
            byteCount: byteCount,
            canBeSmaller: canBeSmaller,
            isSmallerOpened: isSmallerOpened,
            // Measured before it is converted, which could cut the end of one that lasts too long.
            durationMs: isSmallerOpened ? try await WinkMedia.durationMs(of: file, kind: kind) : nil,
            folder: folder
        )
    }

    private func smallestVersion(
        of original: Original,
        transcodeVideo: @escaping WinkMedia.TranscodeVideo
    ) async throws -> WinkMedia.Version {
        guard original.kind == .video else {
            guard original.isSmallerOpened else { return WinkMedia.Version() }
            let media = await WinkMedia.prepareImageOrAudio(
                file: original.file,
                contentType: original.contentType,
                scratch: original.folder
            )
            return WinkMedia.Version(media: media)
        }
        guard original.canBeSmaller, original.isSmallerOpened else {
            return .originalVideo(original.canBeSmaller ? .incompatible : .unsupported)
        }
        return try await WinkMedia.prepareVideo(
            file: original.file,
            bytes: original.byteCount,
            scratch: original.folder,
            transcode: transcodeVideo
        )
    }

    /// Checks that what would go of an attachment is within the limits.
    ///
    /// - Throws: The refusal that Wink Cloud would give.
    private func check(_ version: WinkMedia.Version, of original: Original) async throws -> PreparedUpload {
        try Task.checkCancellation()
        let source = version.media?.url ?? original.file
        let byteCount = try Self.byteCount(of: source)
        _ = try Declaration.sealedSize(ofPlain: byteCount, for: original.kind)
        let declaration = try Declaration(
            bytes: byteCount,
            mediaType: original.kind,
            durationMs: try await durationMs(of: version, original)
        )
        return PreparedUpload(
            source: source,
            folder: original.folder,
            declaration: declaration,
            media: version.media,
            videoTransfer: version.videoTransfer,
            resumed: nil
        )
    }

    /// Returns how long lasts what the computer will play: the original if it is packed whole, or else the version.
    private func durationMs(of version: WinkMedia.Version, _ original: Original) async throws -> Int? {
        guard let media = version.media, media.marker != WinkMedia.packetMarker else {
            if let durationMs = original.durationMs { return durationMs }
            return try await WinkMedia.durationMs(of: original.file, kind: original.kind)
        }
        if let durationMs = version.durationMs { return durationMs }
        return try await WinkMedia.durationMs(of: media.url, kind: original.kind)
    }

    /// Returns how many bytes a file has, as it is on disk.
    ///
    /// A `URL` may remember the size that it had before the recorder closed it.
    private static func byteCount(of file: URL) throws -> Int {
        try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int ?? -1
    }
}

// MARK: - Going on

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Returns the upload that an earlier attempt left half way, if it can go on.
    ///
    /// One that cannot is forgotten.
    ///
    /// - Throws: ``AwaitingPresence`` when it must wait, or that what was noted of it is no longer good.
    private func resumedUpload(of file: URL, kind: WinkMedia.Kind, in folder: URL) throws -> PreparedUpload? {
        guard let upload = try Upload.saved(in: folder) else { return nil }
        try upload.validate(for: kind)
        // The parts that are up are not read again. The others must be of the same bytes.
        let hasItsBytes = try upload.hasAllParts || upload.hasSealedBytes(in: folder)
        let isPacked = upload.file.transfer != nil
        if hasItsBytes, !isPacked || state.supportsWinkTransfer {
            return PreparedUpload(
                source: file,
                folder: folder,
                declaration: upload.declaration,
                media: nil,
                videoTransfer: upload.file.videoTransfer,
                resumed: upload
            )
        }
        if isPacked, !state.hasRecentPresence { throw AwaitingPresence() }
        try Upload.forget(in: folder)
        return nil
    }
}
