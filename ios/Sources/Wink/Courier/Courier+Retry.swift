import Foundation
import WinkProtocol

/// Sending again what failed. It becomes another instruction, which says what it repeats and stands for it in the queue.
extension Courier {
    /// Sends again an instruction that failed.
    ///
    /// All of it happens before this returns, so a second tap finds the first retry in the record.
    ///
    /// - Parameters:
    ///   - id: The instruction.
    ///   - isDiscarded: Whether the queue gave it up after the computer had it, with no word of how it ended.
    /// - Returns: The identifier of the new instruction, or nil when it cannot be sent again.
    func retry(_ id: String, isDiscarded: Bool = false) -> String? {
        guard WinkProtocol.isValidID(id), !record.contains(id, in: .tooOld),
            record.contains(id, in: .failed) || (isDiscarded && record.wasReceived(id)),
            var instruction = record.instruction(id), instruction.id == id,
            let retries = retriesInTheOutbox(), retries[id] == nil
        else { return nil }
        instruction.thread = conversation(of: instruction, after: retries)
        guard canFollow(instruction.thread), canSendAgain(instruction) else { return nil }
        let files = record.files(of: instruction)
        guard files.count == instruction.attachments?.count ?? 0 else { return nil }
        return send(
            text: instruction.text,
            attachments: files,
            kind: instruction.kind,
            refersTo: instruction.refersTo,
            view: instruction.view,
            recording: instruction.recording,
            retryOf: id,
            inReplyTo: instruction.inReplyTo,
            thread: instruction.thread,
            answers: instruction.answers,
            option: instruction.option
        )
    }

    /// Whether an instruction can go again with all that it had.
    ///
    /// It never goes without a file that is missing.
    func canSendAgain(_ instruction: Instruction) -> Bool {
        guard WinkProtocol.isValidID(instruction.id), record.instruction(instruction.id)?.id == instruction.id,
            !record.contains(instruction.id, inAnyOf: .expired, .ended, .done),
            !record.wasRejected(instruction.id), !followsRejected(instruction)
        else { return false }
        return (instruction.attachments ?? []).allSatisfy { attachment in
            WinkProtocol.isValidFileName(attachment.name)
                && isReadable(record.box(of: instruction.id).appendingPathComponent(attachment.name), byteCount: attachment.size)
        }
    }

    /// Whether a file is there, whole.
    private func isReadable(_ file: URL, byteCount: Int?) -> Bool {
        let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard let values, values.isRegularFile == true, values.isSymbolicLink == false, let size = values.fileSize else { return false }
        return size == byteCount ?? size && FileManager.default.isReadableFile(atPath: file.path)
    }
}

// MARK: - What repeats what

extension Courier {
    /// Returns the retry of each instruction that has one, by what it repeats.
    ///
    /// A retry that is being withdrawn still counts until the other side answers.
    ///
    /// - Parameter outbox: The instructions of the outbox.
    /// - Returns: The retries, or nil when the record cannot be read.
    func retries(in outbox: [Instruction]) -> [String: String]? {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: record.folder(of: .withdrawn).path) else { return nil }
        var retries = pastRetries
        for instruction in outbox {
            guard let original = instruction.retryOf, !record.contains(instruction.id, in: .ended) else { continue }
            retries[original] = instruction.id
        }
        for id in names where WinkProtocol.isValidID(id) {
            guard let withdrawn = record.document(of: id, in: .withdrawn)?.instruction, withdrawn.id == id else { return nil }
            if let original = withdrawn.retryOf { retries[original] = id }
        }
        return retries
    }

    private func retriesInTheOutbox() -> [String: String]? {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: record.folder(of: .outbox).path) else { return nil }
        var outbox: [Instruction] = []
        for id in names where WinkProtocol.isValidID(id) {
            // Pending withdrawals move their manifest to .withdrawn, validated by retries(in:).
            if record.isWithdrawn(id) { continue }
            guard let instruction = record.instruction(id) else {
                // A send can stop after copying files but before committing its manifest.
                guard !record.hasManifest(id), let entries = try? FileManager.default.contentsOfDirectory(atPath: record.box(of: id).path),
                    !entries.contains(record.manifest(of: id).lastPathComponent)
                else { return nil }
                // A rewrite can also leave a gap after handover. Preserve the retry link.
                if record.wasHanded(id) || record.wasReceived(id) {
                    guard let saved = record.document(of: id, in: .sent) ?? record.document(of: id, in: .handed),
                        saved.instruction.id == id
                    else { return nil }
                    outbox.append(saved.instruction)
                }
                continue
            }
            guard instruction.id == id else { return nil }
            outbox.append(instruction)
        }
        return retries(in: outbox)
    }

    /// Returns the task whose conversation an instruction belongs to, when that task failed and was sent again.
    ///
    /// Only one that never went moves to the retry, and only as far as the first task that the other side has. The queue shows it there,
    /// and what is written changes only if the person sends it again.
    func conversation(of instruction: Instruction, after retries: [String: String]) -> String? {
        guard var parent = instruction.thread, retries[parent] != nil, !record.wasHanded(instruction.id),
            !record.wasReceived(instruction.id)
        else { return instruction.thread }
        var seen: Set<String> = []
        while let retry = retries[parent], seen.insert(parent).inserted, WinkProtocol.isValidID(parent),
            record.contains(parent, in: .failed), !record.contains(parent, inAnyOf: .sent, .received), !record.isWithdrawn(retry)
        {
            parent = retry
        }
        return parent
    }

    /// Whether the other side has the task that an instruction would follow.
    func canFollow(_ parent: String?) -> Bool {
        guard let parent, WinkProtocol.isValidID(parent) else { return true }
        if record.contains(parent, inAnyOf: .withdrawn, .ended) { return false }
        // A task that was not sent from this app is not in the outbox.
        return record.contains(parent, inAnyOf: .received, .sent) || record.instruction(parent) == nil
    }
}

// MARK: - Discarding what was refused

extension Courier {
    /// Whether an instruction never went and follows one that was refused, and so can never go.
    ///
    /// It is still the person's, also after the other one is discarded or the app starts again.
    func followsRejected(_ instruction: Instruction) -> Bool {
        guard let parent = instruction.thread ?? instruction.refersTo, WinkProtocol.isValidID(parent) else { return false }
        return record.wasRejected(parent) && !record.contains(parent, inAnyOf: .sent, .received)
            && !record.contains(instruction.id, inAnyOf: .handed, .sent, .received) && instruction.from == nil
    }

    /// Whether an instruction can be discarded here alone, because the other side surely does not have it.
    func canDiscard(_ instruction: Instruction) -> Bool {
        let id = instruction.id
        guard WinkProtocol.isValidID(id), instruction.from == nil, record.contains(id, in: .failed),
            !record.contains(id, inAnyOf: .ended, .withdrawn, .sent, .received, .done), !handing.contains(id),
            record.wasRejected(id) || followsRejected(instruction), var current = record.instruction(id)
        else { return false }
        // The queue may show it in the conversation of a retry. The same is done here, so that a row drawn before cannot discard what has
        // changed since.
        if current.thread != nil {
            guard let retries = retriesInTheOutbox() else { return false }
            current.thread = conversation(of: current, after: retries)
            // The queue orders offline replies by their local timestamp, which can be more precise than the document.
            if let queued = record.queuedAt(id), instruction.createdAt == queued { current.createdAt = queued }
        }
        return current == instruction
    }

    /// Discards an instruction that was refused, with its files.
    func discard(_ instruction: Instruction) {
        guard canDiscard(instruction) else { return }
        let id = instruction.id
        let attributes = try? FileManager.default.attributesOfItem(atPath: record.box(of: id).path)
        guard attributes?[.type] as? FileAttributeType == .typeDirectory, record.add(id, to: .ended) else { return }
        let names = Set((instruction.attachments ?? []).map(\.name))
        record.removeFiles(of: id) { names.contains($0) }
        forgetDelivery(of: id)
        changed()
    }
}
