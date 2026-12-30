#if os(iOS)
import Foundation
import WinkProtocol

// MARK: - The rows

extension Wink {
    /// The receipts of the tasks that the agent is on, each with its step.
    public static var working: URL { subfolder(Layout.working) }

    /// The receipts of the tasks that the agent could not do, each with its reason.
    public static var failed: URL { subfolder(Layout.failed) }

    /// Returns the rows of the queue, the oldest first.
    static func items(now: Date = Date()) -> [QueueItem] {
        QueueReader(courier: courier, now: now).items()
    }

    /// Sends again a task that failed or was given up, as a new one.
    ///
    /// - Returns: The identifier of the new one, or nil when it cannot be sent again.
    @discardableResult
    static func retry(_ item: QueueItem) -> String? {
        guard Startup.enabled, let current = items().first(where: { $0.id == item.id }), current.offersRetry else { return nil }
        switch current.stage {
        case .failed: return courier.retry(current.id)
        case .discarded: return courier.retry(current.id, isDiscarded: true)
        case .toSend, .received, .working, .done, .withdrawn: return nil
        }
    }
}

// MARK: - What came from the computer

extension Wink {
    /// The entries that were read, by the name of their file: they never change.
    private static var knownEntries: [String: ThreadEntry] = [:]

    /// Returns what the agent said, by the task of each conversation, the oldest first.
    static func entries() -> [String: [ThreadEntry]] {
        Dictionary(grouping: allEntries().filter { !$0.isFromOutside }, by: \.thread)
    }

    /// Returns the tasks and the messages that were sent from outside the app, for example from a terminal.
    ///
    /// They are like those of the app, with who sent them. Their files stay on the computer.
    static func fromOutside() -> [Instruction] {
        allEntries().compactMap { entry in
            guard entry.isFromOutside, let id = entry.about, WinkProtocol.isValidID(id) else { return nil }
            let isMessage = entry.kind == .message
            return Instruction(
                id: id,
                createdAt: entry.at,
                kind: isMessage ? .message : nil,
                text: entry.text,
                attachments: entry.attachments,
                thread: isMessage ? entry.thread : nil,
                from: entry.by ?? ""
            )
        }
    }

    /// Returns every entry, the oldest first, but for those of the tests of the connection.
    private static func allEntries() -> [ThreadEntry] {
        let folder = subfolder(Layout.thread)
        let roundTripIDs = courier.roundTripIDs
        return names(in: folder).filter { $0.hasSuffix(".json") }
            .compactMap { entry(named: $0, in: folder) }
            .filter { !roundTripIDs.contains($0.thread) }
            .sorted { $0.id < $1.id }
    }

    /// Reads an entry, or returns nil for one that is half written, which is read on a later round.
    private static func entry(named name: String, in folder: URL) -> ThreadEntry? {
        if let known = knownEntries[name] { return known }
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(name)),
            let entry = try? WinkProtocol.decoder().decode(ThreadEntry.self, from: data),
            WinkProtocol.isValidID(entry.id), WinkProtocol.isValidID(entry.thread)
        else { return nil }
        knownEntries[name] = entry
        return entry
    }
}

extension ThreadEntry {
    /// Whether it is a task or a message of the user, sent from outside the app.
    fileprivate var isFromOutside: Bool { kind == .task || kind == .message }
}
#endif
