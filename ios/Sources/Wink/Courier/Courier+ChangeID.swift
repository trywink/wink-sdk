import Foundation
import WinkProtocol

/// Another identifier for an instruction whose own the other side does not take.
///
/// The other side keeps nothing under the old one, so nothing is owed there for it.
extension Courier {
    /// Returns the identifier that an instruction has now.
    func currentID(of id: String) -> String {
        var id = id
        while let newID = newIDs[id] { id = newID }
        return id
    }

    /// Gives an instruction another identifier, with all that the record has of it.
    ///
    /// The record notes both identifiers while it happens, so a change that is cut short is finished or undone later.
    ///
    /// - Returns: The new identifier, or nil when the instruction stays as it was.
    func changeID(of id: String) -> String? {
        guard var instruction = record.instruction(id) else { return nil }
        let newID = makeID()
        guard record.write(Data(newID.utf8), of: id, in: .renamed) else { return nil }
        instruction.id = newID
        do {
            try link(id, to: newID)
            // Written last, because it makes the new folder whole.
            try WinkProtocol.encoder().encode(instruction).write(to: record.manifest(of: newID), options: .winkAtomic)
        } catch {
            record.remove(newID, from: .outbox, .madeOffline, .roundTrips)
            record.remove(id, from: .renamed)
            return nil
        }
        newIDs[id] = newID
        finishRenaming(id)
        return newID
    }

    /// Gives the files and the notes of an instruction to its new identifier.
    private func link(_ id: String, to newID: String) throws {
        let files = FileManager.default
        try files.createDirectory(at: record.box(of: newID), withIntermediateDirectories: true)
        for name in try files.contentsOfDirectory(atPath: record.box(of: id).path) where name != Layout.manifest {
            try files.linkItem(
                at: record.box(of: id).appendingPathComponent(name),
                to: record.box(of: newID).appendingPathComponent(name)
            )
        }
        if record.contains(id, in: .roundTrips) {
            try files.linkItem(at: record.file(id, in: .roundTrips), to: record.file(newID, in: .roundTrips))
        }
        if record.contains(id, in: .madeOffline) {
            try files.linkItem(at: record.file(id, in: .madeOffline), to: record.file(newID, in: .madeOffline))
        }
    }
}

// MARK: - The change that was cut short

extension Courier {
    /// Finishes or undoes every change of identifier that was cut short.
    func finishRenaming() {
        for id in record.ids(in: .renamed) { finishRenaming(id) }
    }

    /// Lets the old identifier go once the new one is whole.
    ///
    /// If it is not, the new one goes and the old one stays.
    func finishRenaming(_ id: String) {
        guard let newID = newID(noted: id) else {
            record.remove(id, from: .renamed)
            return
        }
        if record.hasManifest(newID) {
            // The old folder stays until all that followed it follows the new one, also when this is cut short.
            guard follow(newID, inPlaceOf: id) else { return }
            record.remove(id, from: .outbox, .roundTrips, .madeOffline)
            record.remove(id, from: .handed, .sent, .travelled, .notBefore, .expiry, .cap, .waiting)
        } else {
            record.remove(newID, from: .outbox, .roundTrips, .madeOffline)
        }
        record.remove(id, from: .renamed)
    }

    /// Returns the new identifier that the record notes for one that is being changed.
    func newID(noted id: String) -> String? {
        guard let data = record.data(of: id, in: .renamed) else { return nil }
        let newID = String(decoding: data, as: UTF8.self)
        return WinkProtocol.isValidID(newID) ? newID : nil
    }

    /// Makes the instructions that follow one follow another in its place.
    ///
    /// - Returns: Whether all of them were written.
    private func follow(_ newID: String, inPlaceOf id: String) -> Bool {
        for child in record.ids(in: .outbox) where child != id && child != newID {
            guard var instruction = record.instruction(child), instruction.thread == id || instruction.refersTo == id else { continue }
            if instruction.thread == id { instruction.thread = newID }
            if instruction.refersTo == id { instruction.refersTo = newID }
            guard let document = try? WinkProtocol.encoder().encode(instruction), record.writeManifest(document, of: child) else {
                return false
            }
        }
        return true
    }
}

// MARK: - Written too long ago

extension Courier {
    /// Whether an instruction was written too long ago, and goes only if the person sends it again.
    func awaitsResend(_ id: String) -> Bool {
        record.contains(id, in: .tooOld) && record.contains(id, in: .failed)
            && !record.contains(id, inAnyOf: .expired, .received, .done)
    }

    /// Sends again, with another identifier, an instruction that was written too long ago.
    func resend(_ id: String) {
        guard WinkProtocol.isValidID(id), awaitsResend(id), !record.contains(id, inAnyOf: .renamed, .sent),
            let instruction = record.instruction(id), (instruction.attachments ?? []).allSatisfy({ $0.file == nil })
        else { return }
        let note = record.data(of: id, in: .tooOld)
        let offset = note.flatMap { try? JSONDecoder().decode(TimeInterval.self, from: $0) }
        if let offset, offset.isFinite { clockOffset = offset }
        _ = changeID(of: id)
        changed()
    }
}
