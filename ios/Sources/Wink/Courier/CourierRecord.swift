import Foundation
import WinkProtocol

/// What Wink keeps on the device of the instructions that it sends: a folder with a section for each thing that is noted of them.
///
/// The queue and the conversations are drawn from it. The app's next version reads what this one writes, so the names on the disk never
/// change.
struct CourierRecord {
    /// Where the record is.
    let root: URL
}

// MARK: - Sections

extension CourierRecord {
    /// A folder of the record, where the file of each instruction has its identifier for a name.
    struct Section: Hashable {
        let name: String
    }
}

/// What the queue shows (docs/PROTOCOL.md).
extension CourierRecord.Section {
    /// What was sent: a folder for each instruction, with its files and, written last, its document.
    static let outbox = Self(name: Layout.outbox)
    /// Those that the computer has.
    static let received = Self(name: Layout.received)
    /// Those that an agent is on, each with its step.
    static let working = Self(name: Layout.working)
    /// Those that are done, each with its reply.
    static let done = Self(name: Layout.done)
    /// Those that failed, each with its reason.
    static let failed = Self(name: Layout.failed)
    /// The entries of the conversations, each in `<id>.json`.
    static let thread = Self(name: Layout.thread)
}

/// What is known of one that is sent.
extension CourierRecord.Section {
    /// Those handed to the transport at least once, noted before handing them.
    ///
    /// The other side may have it even if no answer came, so a withdrawal must follow it there. Until it is answered, the file is the
    /// document as it was handed, which is what goes again. Once it is answered, it is empty.
    static let handed = Self(name: ".handed")
    /// The document as it last went.
    ///
    /// An edit goes when the one in the outbox is no longer this one.
    static let sent = Self(name: ".sent")
    /// The document as it travelled, when the transport added to it.
    ///
    /// The next edit is built on it.
    static let travelled = Self(name: ".went")
    /// When the other side lets it go if the computer has not taken it, by the other side's clock.
    static let expiry = Self(name: ".expires")
    /// Until when it takes the place of an open task: the same time, kept after its receipts come.
    static let openUntil = Self(name: ".open-until")
    /// Those that Wink Cloud counted as a send.
    static let counted = Self(name: ".counted")
    /// Those made while the computer was not listening, which its presence cannot tell later.
    static let madeOffline = Self(name: ".offline")
    /// The tests of the connection, each with its own mark.
    ///
    /// They show nowhere.
    static let roundTrips = Self(name: ".round-trips")
}

/// What holds one back.
extension CourierRecord.Section {
    /// When to try a send or an edit again, as the other side said.
    static let notBefore = Self(name: ".not-before")
    /// Which limit holds it back until then.
    static let cap = Self(name: ".cap")
    /// Those that go when another one ends.
    static let waiting = Self(name: ".waiting")
    /// The document while a withdrawal waits for its answer.
    static let withdrawn = Self(name: ".withdrawn")
    /// When to try the withdrawal again.
    static let withdrawalNotBefore = Self(name: ".withdrawal-not-before")
    /// The new identifier of one that is being given another, by the old one.
    static let renamed = Self(name: ".renamed")
}

/// How one ended here, with no word of the computer.
extension CourierRecord.Section {
    /// Those that the person withdrew or discarded.
    static let ended = Self(name: ".ended")
    /// Those that nobody took in time.
    static let expired = Self(name: ".expired")
    /// Those written too long ago, each with how far off this device's clock is.
    ///
    /// They go if the person sends them again.
    static let tooOld = Self(name: ".id-too-old")
    /// Those whose files were refused.
    static let rejectedMedia = Self(name: ".rejected-media")
    /// Those whose text was refused.
    static let rejectedText = Self(name: ".rejected-text")
    /// Those whose last change was refused.
    ///
    /// They stay as they last went.
    static let editFailed = Self(name: ".edit-failed")
}

// MARK: - Files

extension CourierRecord {
    /// Returns the folder of a section, made if it was not there.
    func folder(of section: Section) -> URL {
        let folder = root.appendingPathComponent(section.name, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// Returns where a section keeps an instruction.
    func file(_ id: String, in section: Section) -> URL {
        folder(of: section).appendingPathComponent(id)
    }

    /// Returns the instructions that a section has.
    func ids(in section: Section) -> [String] {
        let names = try? FileManager.default.contentsOfDirectory(atPath: folder(of: section).path)
        return (names ?? []).filter(WinkProtocol.isValidID)
    }

    /// Older versions only left an empty marker.
    func queuedAt(_ id: String) -> Date? {
        guard let data = data(of: id, in: .madeOffline) else { return nil }
        guard let seconds = TimeInterval(String(decoding: data, as: UTF8.self)), seconds.isFinite else {
            return modificationDate(of: id, in: .madeOffline)
        }
        return Date(timeIntervalSince1970: seconds)
    }

    /// Orders messages written in the same second by their local timestamps, since identifier suffixes are random.
    func deliveryOrder() -> [String] {
        let ids = ids(in: .outbox).sorted()
        let offline = Set(self.ids(in: .madeOffline))
        guard offline.count > 1 else { return ids }
        var result = ids
        let positions = ids.indices.filter { offline.contains(ids[$0]) }
        for group in Dictionary(grouping: positions, by: { ids[$0].dropLast(4) }).values where group.count > 1 {
            let dated = group.map { index in
                (queuedAt(ids[index]) ?? .distantPast, ids[index])
            }
            for (index, item) in zip(group, dated.sorted(by: <)) { result[index] = item.1 }
        }
        return result
    }

    /// Whether a section has an instruction.
    func contains(_ id: String, in section: Section) -> Bool {
        FileManager.default.fileExists(atPath: file(id, in: section).path)
    }

    /// Whether any of these sections has an instruction.
    func contains(_ id: String, inAnyOf sections: Section...) -> Bool {
        sections.contains { contains(id, in: $0) }
    }

    /// Notes an instruction in a section with an empty file, which replaces the one it had.
    ///
    /// - Returns: Whether it was written.
    @discardableResult
    func add(_ id: String, to section: Section) -> Bool {
        guard WinkProtocol.isValidID(id) else { return false }
        return FileManager.default.createFile(
            atPath: file(id, in: section).path,
            contents: nil,
            attributes: QueueProtection.attributes
        )
    }

    /// Takes an instruction out of these sections.
    func remove(_ id: String, from sections: Section...) {
        for section in sections {
            try? FileManager.default.removeItem(at: file(id, in: section))
        }
    }

    /// Returns what a section keeps of an instruction.
    func data(of id: String, in section: Section) -> Data? {
        try? Data(contentsOf: file(id, in: section))
    }

    /// Writes what a section keeps of an instruction, whole or not at all.
    ///
    /// - Returns: Whether it was written.
    @discardableResult
    func write(_ data: Data, of id: String, in section: Section) -> Bool {
        let written: Void? = try? data.write(to: file(id, in: section), options: .winkAtomic)
        return written != nil
    }

    /// When a section last wrote an instruction.
    ///
    /// The files of the receipts are dated as the receipts.
    func modificationDate(of id: String, in section: Section) -> Date? {
        let attributes = try? FileManager.default.attributesOfItem(atPath: file(id, in: section).path)
        return attributes?[.modificationDate] as? Date
    }
}

// MARK: - Dates

extension CourierRecord {
    /// Returns the time that a section notes of an instruction.
    func date(of id: String, in section: Section) -> Date? {
        guard let data = data(of: id, in: section) else { return nil }
        return WinkProtocol.parseDate(String(decoding: data, as: UTF8.self))
    }

    /// Notes a time of an instruction in a section.
    func write(_ date: Date, of id: String, in section: Section) {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        write(Data(format.string(from: date).utf8), of: id, in: section)
    }
}
