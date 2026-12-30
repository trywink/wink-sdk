#if os(iOS)
import Foundation
import WinkProtocol

// MARK: - Where everything is

extension Wink {
    /// Where the captures, the recordings and the tasks are: `Wink`, in the Application Support of the app.
    public static let folder: URL = {
        var folder = LocalNames.home.appendingPathComponent(LocalNames.folder, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        return folder
    }()

    /// The tasks that this device has sent: a folder for each, with its files and its `instruction.json`.
    public static var outbox: URL { subfolder(Layout.outbox) }

    /// The receipts of the tasks that the agent's side has taken.
    public static var received: URL { subfolder(Layout.received) }

    /// The receipts of the tasks that the agent has finished.
    public static var done: URL { subfolder(Layout.done) }

    static func subfolder(_ name: String) -> URL {
        let subfolder = folder.appendingPathComponent(name, isDirectory: true)
        try? FileManager.default.createDirectory(at: subfolder, withIntermediateDirectories: true)
        return subfolder
    }

    /// Returns the names of what is in a folder.
    static func names(in folder: URL) -> Set<String> {
        let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path)
        return Set(names ?? [])
    }
}

// MARK: - What was sent

extension Wink {
    /// A task that was sent from this device.
    public struct Queued: Identifiable, Equatable {
        /// Its identifier, which sorts by time.
        public let id: String
        /// When the user sent it.
        public let date: Date
        /// What the user wrote.
        public let text: String
        /// The names of its files.
        public let files: [String]
    }

    /// Returns the tasks still waiting for the agent, the oldest first.
    ///
    /// Withdrawn and discarded tasks can keep their documents for history after leaving the queue.
    public static func queue() -> [Queued] {
        let untaken = names(in: outbox).subtracting(names(in: received))
        return queued(untaken.subtracting(courier.record.ids(in: .ended)))
    }

    /// Returns the tasks that the agent's side has taken and are not over yet, the oldest first.
    public static func toProcess() -> [Queued] {
        let taken = names(in: outbox).intersection(names(in: received))
        return queued(taken.subtracting(names(in: done)).subtracting(names(in: failed)))
    }

    /// Returns whether the agent's side has taken a task.
    public static func wasReceived(_ id: String) -> Bool {
        FileManager.default.fileExists(atPath: received.appendingPathComponent(id).path)
    }

    /// Reads a task or a message as it was sent.
    static func instruction(_ id: String) -> Instruction? {
        let manifest = outbox.appendingPathComponent(id).appendingPathComponent(Layout.manifest)
        guard let data = try? Data(contentsOf: manifest) else { return nil }
        return try? WinkProtocol.decoder().decode(Instruction.self, from: data)
    }

    /// Returns the tasks with some identifiers, but for the tests of the connection.
    ///
    /// Identifiers sort by time.
    private static func queued(_ ids: Set<String>) -> [Queued] {
        ids.subtracting(courier.roundTripIDs).sorted().compactMap(instruction).map { instruction in
            Queued(
                id: instruction.id,
                date: instruction.createdAt,
                text: instruction.text,
                files: (instruction.attachments ?? []).map(\.name)
            )
        }
    }
}
#endif
