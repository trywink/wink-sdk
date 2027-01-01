import Foundation
import WinkProtocol
import WinkSealed

/// What the person sends, written in the outbox for the next round.
extension Courier {
    /// Writes an instruction in the outbox with a copy of its files, and starts a round.
    ///
    /// - Parameters:
    ///   - text: What it says.
    ///   - files: Its files, each with the name that it will have on the computer.
    ///   - kind: What it is. When nil, it is a message if it belongs to a conversation, and a task if not.
    ///   - refersTo: The instruction that it corrects or cancels.
    ///   - view: The screen that its capture shows.
    ///   - recording: The details of its recording.
    ///   - retryOf: The failed one that it repeats.
    ///   - inReplyTo: The one whose reply it answers.
    ///   - thread: The task whose conversation it belongs to.
    ///   - answers: The question that it answers.
    ///   - option: The option that the person chose.
    ///   - roundTrip: The test of the connection that it is, which the queue does not show.
    /// - Returns: Its identifier, or nil when it could not be written or nothing can follow what it follows.
    @discardableResult
    func send(
        text: String,
        attachments files: [URL],
        kind: Instruction.Kind? = nil,
        refersTo: String? = nil,
        view: Instruction.View? = nil,
        recording: Instruction.Recording? = nil,
        retryOf: String? = nil,
        inReplyTo: String? = nil,
        thread: String? = nil,
        answers: String? = nil,
        option: Int? = nil,
        roundTrip: UUID? = nil
    ) -> String? {
        guard files.count <= Envelope.maxFileCount, UserText.accepts(text) else { return nil }
        let refersTo = refersTo.map(currentID(of:))
        let thread = thread.map(currentID(of:))
        if let parent = thread ?? refersTo, WinkProtocol.isValidID(parent), !acceptsMore(parent) { return nil }

        let id = makeID()
        do {
            try FileManager.default.createDirectory(at: record.box(of: id), withIntermediateDirectories: true)
            let attachments = try files.map { try copy($0, to: id) }
            var instruction = Instruction(
                id: id,
                kind: kind ?? (thread == nil ? nil : .message),
                refersTo: refersTo,
                text: text,
                attachments: attachments.isEmpty ? nil : attachments,
                view: view,
                recording: recording,
                retryOf: retryOf,
                inReplyTo: inReplyTo,
                thread: thread,
                answers: answers,
                option: option
            )
            stamp(&instruction)
            // Noted before the document, so that the queue never shows it.
            if let roundTrip { try noteRoundTrip(roundTrip, as: id) }
            if !isConnected {
                // Keep subsecond order across restarts without changing the instruction on the wire.
                try Data(String(Date().timeIntervalSince1970).utf8).write(to: record.file(id, in: .madeOffline), options: .winkAtomic)
            }
            // Written last: a folder without its document is incomplete, and nobody takes it.
            try WinkProtocol.encoder().encode(instruction).write(to: record.manifest(of: id), options: .winkAtomic)
        } catch {
            record.remove(id, from: .outbox, .roundTrips, .madeOffline)
            return nil
        }
        requestDelivery(id)
        return id
    }

    /// Whether an instruction can still be answered, corrected or cancelled.
    private func acceptsMore(_ parent: String) -> Bool {
        if record.contains(parent, in: .ended) || record.wasRejected(parent) || notice(parent) == .expired { return false }
        // Those already written move with it to its new identifier. One that still names the old one must not become a task of its own.
        return !(record.contains(parent, in: .tooOld) && record.instruction(parent) == nil)
    }

    /// Makes an identifier that the record does not have, by the other side's clock.
    func makeID() -> String {
        var id: String
        repeat {
            id = WinkProtocol.makeID(at: Date().addingTimeInterval(clockOffset))
        } while record.contains(id, inAnyOf: .outbox, .roundTrips)
        return id
    }
}

// MARK: - Its files

extension Courier {
    /// Copies a file into the folder of an instruction, and describes it.
    private func copy(_ file: URL, to id: String) throws -> Instruction.Attachment {
        let copy = record.box(of: id).appendingPathComponent(file.lastPathComponent)
        try QueueProtection.copy(file, to: copy)
        return describe(copy)
    }

    private func describe(_ file: URL) -> Instruction.Attachment {
        let attributes = try? FileManager.default.attributesOfItem(atPath: file.path)
        return .init(
            name: file.lastPathComponent,
            contentType: Instruction.Attachment.contentType(forName: file.lastPathComponent),
            size: attributes?[.size] as? Int
        )
    }
}

// MARK: - Writing it again

extension Courier {
    /// A new capture or recording for an instruction that is still to go.
    ///
    /// It takes the place of the one that it had. A voice note stays.
    struct Replacement {
        var file: URL
        var view: Instruction.View?
        var recording: Instruction.Recording?
    }

    /// Changes an instruction that the computer has not taken: its text, and its capture or recording when there is a new one.
    ///
    /// What it replaces stays while the other side has it or may have it.
    ///
    /// - Returns: False when the computer has it, and then a correction goes, or when it could not be written, and then it is as it was.
    func rewrite(_ id: String, text: String, replacing replacement: Replacement?) -> Bool {
        let id = currentID(of: id)
        guard UserText.accepts(text), !record.wasReceived(id), let previous = record.document(of: id) else { return false }
        var instruction = previous.instruction
        instruction.text = text
        if let replacement {
            // A replacement names no target. Never discard a whole group to replace one file.
            guard (instruction.attachments ?? []).filter({ !$0.isVoiceNote }).count <= 1 else { return false }
            // Without its document nobody takes the folder, so it goes first and is written last.
            try? FileManager.default.removeItem(at: record.manifest(of: id))
            guard replace(with: replacement, in: &instruction) else {
                record.writeManifest(previous.bytes, of: id)
                return false
            }
        }
        guard let document = try? WinkProtocol.encoder().encode(instruction),
            reserveCorrectionIfNeeded(id, document: document),
            record.writeManifest(document, of: id)
        else {
            if !record.hasManifest(id) { record.writeManifest(previous.bytes, of: id) }
            return false
        }
        record.remove(id, from: .rejectedText)
        if instruction.attachments != previous.instruction.attachments { record.remove(id, from: .rejectedMedia) }
        record.removeUnnamedFiles(of: id)
        return true
    }

    /// Puts a new capture or recording in an instruction, in place of the one that it had.
    ///
    /// - Returns: False when its file could not be copied.
    private func replace(with replacement: Replacement, in instruction: inout Instruction) -> Bool {
        let name = replacement.file.lastPathComponent
        let copy = record.box(of: instruction.id).appendingPathComponent(name)
        if !FileManager.default.fileExists(atPath: copy.path) {
            do { try QueueProtection.copy(replacement.file, to: copy) } catch { return false }
        }
        let voiceNotes = (instruction.attachments ?? []).filter { $0.isVoiceNote && $0.name != name }
        instruction.attachments = [describe(copy)] + voiceNotes
        instruction.view = replacement.view
        instruction.recording = replacement.recording
        return true
    }
}

// MARK: - Tests of the connection

extension Courier {
    /// The instructions that are tests of the connection.
    ///
    /// Nothing in them says so, and they show nowhere.
    var roundTripIDs: Set<String> {
        Set(record.ids(in: .roundTrips))
    }

    /// Sends a test of the connection, which a computer with no agent answers with the same words.
    func sendRoundTrip(_ mark: UUID) -> String? {
        send(text: "Wink test " + mark.uuidString, attachments: [], roundTrip: mark)
    }

    /// Returns the identifier that a test has now, which may no longer be the one that it was sent with.
    func roundTripID(for mark: UUID, original: String) -> String? {
        func isTest(_ id: String) -> Bool {
            record.data(of: id, in: .roundTrips) == Data(mark.uuidString.utf8)
        }
        if WinkProtocol.isValidID(original), isTest(original) { return original }
        return roundTripIDs.first(where: isTest)
    }

    private func noteRoundTrip(_ mark: UUID, as id: String) throws {
        try Data(mark.uuidString.utf8).write(to: record.file(id, in: .roundTrips), options: .winkAtomic)
    }
}
