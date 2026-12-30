import Foundation
import WinkProtocol

/// How one goes: handed to the transport as a send or as a change of what went, and its answer written down.
extension Courier {
    /// An instruction in the hands of the transport.
    private struct Handover {
        let id: String
        /// The instruction as it stands in the outbox.
        let current: CourierRecord.Document
        /// The instruction as it last went, or nil the first time.
        let previous: CourierRecord.Document?
        /// The bytes that go now.
        var going: Data

        var instruction: Instruction { current.instruction }
        var isEdit: Bool { previous != nil }
    }

    /// Hands one to the transport, and writes down how it went.
    ///
    /// - Returns: The answer, or nil when it was not handed or was withdrawn meanwhile.
    func hand(_ id: String, to transport: any WinkTransport) async -> Outcome? {
        guard let current = record.document(of: id) else { return nil }
        var handover = Handover(id: id, current: current, previous: record.document(of: id, in: .sent), going: current.bytes)
        requested.remove(id)
        handing.insert(id)
        activityChanged()
        defer {
            handing.remove(id)
            activityChanged()
        }

        let queuedReply = !handover.isEdit && isQueuedReply(handover.instruction)
        let outcome = await submit(&handover, to: transport)
        if queuedReply {
            // One send per second. A different device may have taken the account's turn.
            nextQueuedReply = retryNow().addingTimeInterval(1)
        }
        // Answered, so the next send of this one may be another instruction.
        if !outcome.mustGoAgainAsItWent { record.add(id, to: .handed) }
        // The withdrawal goes after it.
        if record.isWithdrawn(id) { return nil }
        if case .refused(let refusal) = outcome, refusal.code == Refusal.Code.retryingAlone {
            failedAttempts[id, default: 0] += 1
            return outcome
        }
        if outcome != .unreachable { failedAttempts[id] = nil }

        guard await write(outcome, of: handover, by: transport) else { return outcome }
        if record.contains(id, inAnyOf: .received, .failed) {
            settle(id)
            await transport.forgetFinalAnswer(to: id)
        }
        record.removeUnnamedFiles(of: id)
        return outcome
    }

    /// Lets go of what is kept of one that no edit can follow any more, because the computer has it or it is over.
    func settle(_ id: String) {
        transport?.release(id)
        record.remove(id, from: .travelled, .handed, .expiry, .notBefore, .cap, .waiting)
    }
}

// MARK: - Handing it over

extension Courier {
    private func submit(_ handover: inout Handover, to transport: any WinkTransport) async -> Outcome {
        if let previous = handover.previous {
            record.add(handover.id, to: .handed)
            return await submitEdit(of: handover, from: previous, to: transport)
        }
        // What was first handed goes again until it is answered, and what changed meanwhile follows it as an edit. It is noted before the
        // call: the other side may have it even if the app is killed or no answer comes.
        if let handed = record.data(of: handover.id, in: .handed), !handed.isEmpty {
            handover.going = handed
        } else {
            record.write(handover.going, of: handover.id, in: .handed)
        }
        let instruction = CourierRecord.Document(handover.going)?.instruction ?? handover.instruction
        return await submit(instruction, files: record.files(of: instruction), isEdit: false, to: transport)
    }

    private func submitEdit(
        of handover: Handover,
        from previous: CourierRecord.Document,
        to transport: any WinkTransport
    ) async -> Outcome {
        let travelled = record.document(of: handover.id, in: .travelled)?.instruction ?? previous.instruction
        let (edit, newFiles) = Self.edit(turning: travelled, into: handover.instruction)
        let files = record.files(of: handover.instruction).filter { newFiles.contains($0.lastPathComponent) }
        return await submit(edit, files: files, isEdit: true, to: transport)
    }

    private func submit(_ instruction: Instruction, files: [URL], isEdit: Bool, to transport: any WinkTransport) async -> Outcome {
        #if os(iOS)
        // An upload can be cut when the person withdraws it.
        if #available(iOS 26, *), let relay = transport as? RelayDevice, !files.isEmpty {
            let task = Task {
                await isEdit ? relay.edit(instruction, files: files) : relay.send(instruction, files: files)
            }
            relaySubmission = (instruction.id, task)
            defer { relaySubmission = nil }
            return await task.value
        }
        #endif
        return await isEdit ? transport.edit(instruction, files: files) : transport.send(instruction, files: files)
    }

    /// Makes the edit that turns an instruction as it last went into how it now stands.
    ///
    /// - Returns: The instruction, with each attachment that the other side already has as it went, and the names of the new ones.
    nonisolated static func edit(turning previous: Instruction, into current: Instruction) -> (edit: Instruction, newFiles: Set<String>) {
        var edit = current
        var newFiles: Set<String> = []
        edit.attachments = current.attachments?.map { attachment in
            let known = previous.attachments?.first {
                $0.name == attachment.name && ($0.file?.sourceSize ?? $0.size) == attachment.size
            }
            if known == nil { newFiles.insert(attachment.name) }
            return known ?? attachment
        }
        return (edit, newFiles)
    }
}

// MARK: - Its answer

extension Courier {
    /// Writes down the answer to one.
    ///
    /// - Returns: False when the instruction stays as it was, to go again.
    private func write(_ outcome: Outcome, of handover: Handover, by transport: any WinkTransport) async -> Bool {
        let id = handover.id
        switch outcome {
        case .accepted(let travelled, let expires):
            await writeAccepted(handover, as: travelled, expires: expires, by: transport)
        case .taken:
            return writeTaken(handover)
        case .newID(let offset):
            await changeID(of: handover, clockOffset: offset, by: transport)
        case .gone:
            expireTask(id)
        case .unreachable:
            return false
        case .refused(let refusal) where refusal.code == Refusal.Code.withdrawn:
            endWithItsTask(handover)
        case .refused(let refusal) where refusal.reason == .tooManyOpen:
            waitForRoom(id, after: refusal)
        case .refused(let refusal) where handover.isEdit && refusal.retryAt == nil:
            undoEdit(handover)
        case .refused(let refusal):
            writeRefusal(refusal, of: id, sent: handover.going)
        }
        return true
    }

    private func writeAccepted(
        _ handover: Handover,
        as travelled: Instruction?,
        expires: Date?,
        by transport: any WinkTransport
    ) async {
        let id = handover.id
        record.remove(id, from: .editFailed)
        if handover.instruction.attachments?.isEmpty == false { noRoomUntil = .distantPast }
        if let expires {
            record.write(expires, of: id, in: .expiry)
            record.write(expires, of: id, in: .openUntil)
        }
        if await transport.wasCounted(id) { record.add(id, to: .counted) }
        // How it travelled first, and then that it went: cut short between the two, it goes again, and the next edit is never built on what
        // did not go.
        if let travelled, let bytes = try? WinkProtocol.encoder().encode(travelled) {
            record.write(bytes, of: id, in: .travelled)
        } else {
            record.remove(id, from: .travelled)
        }
        // The transport keeps the sealed bytes until this is written, and repeats them if it is not.
        if record.write(handover.going, of: id, in: .sent) { transport.release(id) }
    }

    /// The computer took it before the change arrived: the change goes as a correction, with the capture or the recording if that is new.
    ///
    /// The correction is written before noting that this went. Cut short between the two, it goes twice and never none.
    private func writeTaken(_ handover: Handover) -> Bool {
        if let previous = handover.previous {
            let current = handover.instruction
            let names = (current.attachments ?? []).map(\.name)
            let hasNewFiles = names != (previous.instruction.attachments ?? []).map(\.name)
            let correction = send(
                text: current.text,
                attachments: hasNewFiles ? record.files(of: current) : [],
                kind: .correction,
                refersTo: handover.id,
                view: hasNewFiles ? current.view : nil,
                recording: hasNewFiles ? current.recording : nil
            )
            guard correction != nil else { return false }
        }
        record.write(handover.going, of: handover.id, in: .sent)
        return true
    }

    /// Gives another identifier to one whose own cannot be used.
    ///
    /// The next round sends it.
    private func changeID(of handover: Handover, clockOffset offset: TimeInterval?, by transport: any WinkTransport) async {
        if let offset { clockOffset = offset }
        // Only a send can be refused so: the other side already keeps an edited one under its own.
        guard !handover.isEdit else {
            fail(handover.id)
            return
        }
        guard let newID = changeID(of: handover.id), let instruction = record.instruction(newID) else { return }
        await transport.moved(handover.id, to: instruction)
    }

    /// The task that it follows was withdrawn, so both are over.
    private func endWithItsTask(_ handover: Handover) {
        record.add(handover.id, to: .ended)
        guard let parent = handover.instruction.thread ?? handover.instruction.refersTo, WinkProtocol.isValidID(parent) else { return }
        endWithdrawal(parent)
    }

    /// Leaves an instruction as it last went, because its change was refused.
    ///
    /// If it changed again meanwhile, that goes next.
    private func undoEdit(_ handover: Handover) {
        let id = handover.id
        if let previous = handover.previous, record.manifestData(of: id) == handover.current.bytes {
            record.writeManifest(previous.bytes, of: id)
            record.add(id, to: .editFailed)
        }
        record.remove(id, from: .notBefore)
    }
}
