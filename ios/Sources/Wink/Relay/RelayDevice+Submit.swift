import CryptoKit
import Foundation
import WinkProtocol
import WinkSealed

/// One send or edit, from the instruction as it was written to what Wink Cloud answers (docs/SEALED-FORMAT.md#sending).
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// A send or an edit under way.
    struct Submission {
        let instruction: Instruction
        let files: [URL]
        let isEdit: Bool
        /// Whether its identifier was handed to Wink Cloud in an earlier attempt.
        let wasHanded: Bool
        /// Where its flight is kept.
        let folder: URL
        var flight: Flight
        /// Whether an earlier attempt may have been accepted.
        var mayHaveArrived: Bool
        /// The attachment whose upload goes on from an earlier attempt, while it does.
        var resumedAttachment: Int?
        /// Whether the envelope has begun to go, which it does after the files.
        var isEnvelopeOut = false
        /// Until when Wink Cloud may remember an earlier attempt.
        var rememberedUntil: Date?

        var id: String { instruction.id }

        /// Whether this is the first time that the envelope of a send goes, so Wink Cloud surely did not have it.
        var isFirstPost: Bool { !isEdit && isEnvelopeOut && !mayHaveArrived }

        var flightFile: URL { folder.appendingPathComponent(Flight.file) }

        func save() throws {
            try JSONEncoder().encode(flight).write(to: flightFile, options: .winkAtomic)
        }

        /// Names and lengths alone cannot tell a replacement from the original in the outbox.
        func sourceHash(of attachment: Instruction.Attachment) throws -> Data {
            guard let file = files.first(where: { $0.lastPathComponent == attachment.name }) else { throw WinkMedia.invalid }
            let attributes = try FileManager.default.attributesOfItem(atPath: file.path)
            guard attributes[.type] as? FileAttributeType == .typeRegular, let size = attributes[.size] as? Int,
                attachment.size == nil || attachment.size == size
            else {
                throw WinkMedia.invalid
            }
            let input = try FileHandle(forReadingFrom: file)
            defer { try? input.close() }
            var hash = SHA256()
            var remaining = size
            while remaining > 0 {
                try Task.checkCancellation()
                guard let bytes = try input.read(upToCount: min(remaining, 131_072)), !bytes.isEmpty else { throw WinkMedia.invalid }
                hash.update(data: bytes)
                remaining -= bytes.count
            }
            guard try input.read(upToCount: 1)?.isEmpty != false else { throw WinkMedia.invalid }
            return Data(hash.finalize())
        }

        /// Returns where an attachment is prepared and uploaded from.
        func uploadFolder(of index: Int) -> URL {
            folder.appendingPathComponent(String(index))
        }
    }

    /// Sends an instruction or replaces the one that went, with the limits that are in force as it begins.
    func submit(_ instruction: Instruction, files: [URL], isEdit: Bool) async -> Outcome {
        await RelayPolicy.$current.withValue(state.policy ?? .bootstrap) {
            await submitUnderCurrentPolicy(instruction, files: files, isEdit: isEdit)
        }
    }

    private func submitUnderCurrentPolicy(_ instruction: Instruction, files: [URL], isEdit: Bool) async -> Outcome {
        guard isActive, !state.revoked, isEnrolled else { return .unreachable }
        let id = instruction.id
        guard WinkProtocol.isValidID(id) else { return .refused(Refusal(.cannotSeal)) }
        let wasHanded = state.handed[id] != nil
        var submission = Submission(
            instruction: instruction,
            files: files,
            isEdit: isEdit,
            wasHanded: wasHanded,
            folder: flightFolder(of: id, isEdit: isEdit),
            flight: Flight(source: instruction, travelled: instruction),
            mayHaveArrived: wasHanded
        )
        do {
            return try await submit(&submission)
        } catch let failure as RelayFailure {
            return await outcome(of: failure, for: &submission)
        } catch is AwaitingPresence {
            await requestPresence()
            // It waits by itself: Wink Cloud is there for the others.
            let retryAt = Date().addingTimeInterval(AwaitingPresence.patience)
            return .refused(Refusal(.other, code: Refusal.Code.waitingForVideoPresence, retryAt: retryAt))
        } catch is SealError {
            try? FileManager.default.removeItem(at: submission.folder)
            return .refused(Refusal(.cannotSeal))
        } catch is CancellationError {
            return .unreachable
        } catch let error as URLError where !error.isOfThisFile {
            if submission.isFirstPost, error.isBeforeSending { noteNotAdmitted(&submission) }
            return .unreachable
        } catch {
            return backoff.holdBack(id)
        }
    }

    private func submit(_ submission: inout Submission) async throws -> Outcome {
        if let outcome = try restoreFlight(of: &submission) { return outcome }
        if submission.flight.wire == nil { try await uploadAndSeal(&submission) }
        try checkCanGoOn()
        guard Self.canOpenFiles(of: submission.flight.travelled, supportsTransfer: state.supportsWinkTransfer) else {
            return try await submitWithOriginals(submission)
        }
        if !submission.isEdit { try noteHanded(&submission) }
        return try await post(&submission)
    }

    /// Checks that nothing stopped it while it waited.
    func checkCanGoOn() throws {
        try Task.checkCancellation()
        guard blockedUntil <= Date() else { throw CancellationError() }
        guard isActive, !state.revoked, isEnrolled else { throw URLError(.cancelled) }
    }

    /// Prepares the files again from the originals, because the computer went back to a version that does not open them.
    ///
    /// Only what surely was never admitted can change so. The rest waits for the computer to update again.
    private func submitWithOriginals(_ submission: Submission) async throws -> Outcome {
        guard state.hasRecentPresence else { throw AwaitingPresence() }
        let instruction = submission.instruction
        guard Self.canOpenFiles(of: instruction, supportsTransfer: false) else { return backoff.holdBack(submission.id) }
        if submission.isEdit || !submission.wasHanded {
            try FileManager.default.removeItem(at: submission.folder)
        } else {
            // Preserve the refusal across a restart, even though its sealed envelope must change.
            guard submission.flight.refusedBeforeAdmission == true, let hashes = submission.flight.sourceHashes,
                instruction.attachments?.allSatisfy({ hashes[$0.name] != nil }) == true,
                let fresh = Flight.uploadingAgain(instruction, sourceHashes: hashes)
            else { return backoff.holdBack(submission.id) }
            var retry = submission
            retry.flight = fresh
            try retry.save()
        }
        return await submitUnderCurrentPolicy(instruction, files: submission.files, isEdit: submission.isEdit)
    }
}

extension URLError {
    /// Whether it is about what was being sent, and so the others can go meanwhile.
    fileprivate var isOfThisFile: Bool {
        [.badServerResponse, .resourceUnavailable, .badURL].contains(code)
    }
}

// MARK: - The flight

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Goes on from what an earlier attempt left on disk, if it can be used.
    ///
    /// - Returns: The outcome, when it is already known.
    private func restoreFlight(of submission: inout Submission) throws -> Outcome? {
        let fileManager = FileManager.default
        let instruction = submission.instruction
        if fileManager.fileExists(atPath: submission.flightFile.path) {
            if !submission.isEdit, let answer = FinalAnswer(contentsOf: submission.flightFile) { return answer.outcome }
            let data = try Data(contentsOf: submission.flightFile)
            let flight = try? JSONDecoder().decode(Flight.self, from: data)
            if let flight, flight.source == instruction {
                submission.flight = flight
            } else if flight == nil || submission.isEdit {
                // Nothing in it can be used: it is made again from the outbox.
                try fileManager.removeItem(at: submission.folder)
            } else {
                return backoff.holdBack(submission.id)
            }
        }
        let hasLostItsBytes = submission.wasHanded && !fileManager.fileExists(atPath: submission.flightFile.path)
        if !submission.isEdit, hasLostItsBytes { submission.flight.resealed = true }
        try fileManager.createDirectory(at: submission.folder, withIntermediateDirectories: true)

        let flight = submission.flight
        submission.mayHaveArrived = flight.mayHaveArrived(wasHanded: submission.wasHanded)
        if !submission.isEdit, !submission.mayHaveArrived, let hashes = flight.sourceHashes {
            for attachment in instruction.attachments ?? [] {
                if let expected = hashes[attachment.name], try submission.sourceHash(of: attachment) != expected {
                    throw WinkMedia.invalid
                }
            }
        }
        if flight.wire == nil || flight.refusedBeforeAdmission == true {
            guard UserText.accepts(instruction.text), UserText.accepts(flight.travelled.text) else {
                return .refused(Refusal(.cannotSeal, code: Refusal.Code.textTooLong))
            }
            if let wire = flight.wire { try flight.checkLimits(envelopeByteCount: wire.count) }
        }
        return nil
    }

    /// Notes that Wink Cloud may have it from now on.
    private func noteHanded(_ submission: inout Submission) throws {
        state.handed = state.handed.filter { $0.value > Date() }
        state.counted = state.counted.intersection(state.handed.keys)
        if submission.flight.refusedBeforeAdmission == true {
            submission.flight.refusedBeforeAdmission = nil
            try submission.save()
        }
        submission.rememberedUntil = state.handed[submission.id]
        state.handed[submission.id] = Date().addingTimeInterval(Self.envelopeLifetime)
        try persist()
    }

    /// Notes that Wink Cloud surely did not take it.
    func noteNotAdmitted(_ submission: inout Submission) {
        submission.flight.refusedBeforeAdmission = true
        try? submission.save()
    }
}

// MARK: - The envelope

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Uploads the files, and seals the envelope that names them.
    private func uploadAndSeal(_ submission: inout Submission) async throws {
        try submission.save()
        let attachments = submission.instruction.attachments ?? []
        guard attachments.count == (submission.flight.travelled.attachments ?? []).count else { throw SealError.badDocument }
        // All of them are checked before any is reserved: a voice note that cannot go must not spend the quota on its capture.
        var uploads: [Int: PreparedUpload] = [:]
        defer { for upload in uploads.values { upload.media?.cleanup() } }
        for (index, attachment) in attachments.enumerated() {
            uploads[index] = try await prepare(attachment, at: index, of: submission)
            if !submission.isEdit, let upload = uploads[index], upload.resumed == nil,
                submission.flight.sourceHashes?[attachment.name] == nil
            {
                let digest = try submission.sourceHash(of: attachment)
                if submission.flight.sourceHashes == nil { submission.flight.sourceHashes = [:] }
                submission.flight.sourceHashes?[attachment.name] = digest
            }
        }
        if !uploads.isEmpty {
            try checkEnvelope(of: submission, with: uploads)
            try submission.save()
            try Task.checkCancellation()
        }
        for index in attachments.indices {
            guard let upload = uploads[index] else { continue }
            try await finish(upload, at: index, of: &submission)
        }
        submission.flight.wire = try sealEnvelope(of: submission.flight)
        try submission.save()
    }

    /// Prepares an attachment, unless it is already up.
    private func prepare(
        _ attachment: Instruction.Attachment,
        at index: Int,
        of submission: Submission
    ) async throws -> PreparedUpload? {
        if let file = submission.flight.travelled.attachments?[index].file {
            let kind = try WinkMedia.Kind(name: attachment.name, contentType: attachment.contentType)
            try submission.flight.declarations?[file.id]?.validate(for: kind, sealedBytes: file.size)
            return nil
        }
        guard let file = submission.files.first(where: { $0.lastPathComponent == attachment.name }) else { throw SealError.badDocument }
        let folder = submission.uploadFolder(of: index)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let upload = try await prepareUpload(of: file, contentType: attachment.contentType, in: folder)
        try checkCanGoOn()
        return upload
    }

    /// Uploads an attachment, and notes where it is.
    private func finish(_ prepared: PreparedUpload, at index: Int, of submission: inout Submission) async throws {
        if prepared.resumed != nil { submission.resumedAttachment = index }
        let file = try await upload(prepared)
        submission.resumedAttachment = nil
        try checkCanGoOn()
        try submission.flight.attach(file, at: index, declaration: prepared.declaration)
        try submission.save()
        try? FileManager.default.removeItem(at: prepared.folder)
    }

    /// Checks that the envelope will be within the limits, before any file is reserved.
    ///
    /// It is sealed with made up identifiers, keys and digests, which always have the same length.
    private func checkEnvelope(of submission: Submission, with uploads: [Int: PreparedUpload]) throws {
        var preview = submission.flight
        let attachments = (submission.instruction.attachments ?? []) + (preview.travelled.attachments ?? [])
        var usedIDs = Set(attachments.compactMap { $0.file?.id })
        var number = 0
        for (index, upload) in uploads {
            var id: String
            repeat {
                number += 1
                id = String(format: "%032x", number)
            } while !usedIDs.insert(id).inserted
            let zeros = String(repeating: "0", count: 64)
            let file = upload.resumed?.file ?? upload.file(id: id, key: zeros, sha256: zeros)
            try preview.attach(file, at: index, declaration: upload.declaration)
        }
        _ = try sealEnvelope(of: preview)
    }

    /// Seals the envelope of a flight whose files are up, and checks that it is within the limits.
    private func sealEnvelope(of flight: Flight) throws -> Data {
        let instruction = flight.travelled
        let files = try (instruction.attachments ?? []).map { attachment -> FileEntry in
            guard let file = attachment.file, SealedFile.plainByteCount(ofSealed: file.size) >= 0 else { throw SealError.badDocument }
            let isRecording =
                try flight.declarations?[file.id]?.recording
                ?? (WinkMedia.Kind(name: attachment.name, contentType: attachment.contentType) == .video)
            return try FileEntry(id: Data(relayHex: file.id), size: UInt64(file.size), recording: isRecording)
        }
        let envelope = try identity.seal(
            WinkProtocol.encoder().encode(instruction),
            kind: .instruction,
            channel: state.channel,
            id: instruction.id,
            about: instruction.effectiveKind == .message ? instruction.thread : instruction.refersTo,
            recipients: [host],
            files: files
        )
        try flight.checkLimits(envelopeByteCount: envelope.count)
        return envelope
    }

    private func post(_ submission: inout Submission) async throws -> Outcome {
        let id = submission.id
        guard let envelope = submission.flight.wire else { throw SealError.badDocument }
        let path = submission.isEdit ? "/envelopes/" + id : "/envelopes"
        let method: RelayRequest.Method = submission.isEdit ? .put : .post
        if !submission.isEdit {
            while sendingEnvelope { try await Task.sleep(for: .milliseconds(50)) }
            sendingEnvelope = true
        }
        defer {
            if !submission.isEdit {
                sendingEnvelope = false
                if submission.isEnvelopeOut { nextEnvelope = max(nextEnvelope, Date().addingTimeInterval(1)) }
            }
        }
        if !submission.isEdit, nextEnvelope > Date() {
            if nextEnvelope.timeIntervalSinceNow > 1.1 { return .refused(.retrying(at: nextEnvelope)) }
            try await Task.sleep(for: .seconds(max(0, nextEnvelope.timeIntervalSinceNow)))
            try checkCanGoOn()
        }
        submission.isEnvelopeOut = true
        // In a task of its own, because a withdrawal cuts the upload and never this: what follows would race it.
        let answer: RelayAnswer.Posted
        do {
            answer = try await Task {
                try await request(path, method, .sealed(envelope), as: RelayAnswer.Posted.self)
            }.value
        } catch var failure as RelayFailure where failure.code == "rate_limited" && !submission.isEdit {
            nextEnvelope = retryDate(for: failure, failures: &sendRefusals)
            failure.retryAt = nextEnvelope
            throw failure
        }
        if !submission.isEdit { sendRefusals = 0 }
        guard answer.id == id, let expires = answer.expires else { return backoff.holdBack(id) }
        if let usage = answer.usage.flatMap(WeeklyUsage.init) { _ = await sink?(.usage(usage)) }
        if answer.counted == true {
            state.counted.insert(id)
            try persist()
        }
        // The flight stays until the courier has written that it went. Cut short in between, these same bytes go again.
        return .accepted(as: submission.flight.travelled, expires: expires)
    }
}
