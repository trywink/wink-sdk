#if os(iOS)
import Foundation
import WinkProtocol

/// One thing that was said in a conversation, by the agent or by the user.
enum ConversationLine: Identifiable {
    case entry(ThreadEntry)
    case message(QueueItem)

    var id: String {
        switch self {
        case .entry(let entry): "e" + entry.id
        case .message(let message): "m" + message.id
        }
    }
}

// MARK: - Their order

extension ConversationLine {
    /// Puts all that was said in a task in the order that it was said.
    ///
    /// The clocks of this device and of the computer can differ. So an answer goes after its question, and what is said of a message goes
    /// after it, whatever their times are. At the same time, the agent goes first.
    ///
    /// - Parameters:
    ///   - task: The task.
    ///   - entries: What the agent said in it.
    ///   - messages: What the user wrote in it.
    /// - Returns: The lines, the oldest first.
    static func lines(of task: QueueItem, entries: [ThreadEntry], messages: [QueueItem]) -> [Self] {
        let entries = withEnds(of: [task] + messages, in: task.id, entries: entries)
        let messages = messages.sorted { ($0.instruction.createdAt, $0.id) < ($1.instruction.createdAt, $1.id) }
        let times = ConversationTimes(entries: entries, messages: messages)

        var lines: [Self] = []
        var remaining = messages[...]
        for entry in entries {
            let earlier = remaining.prefix { times.date(of: $0) < times.date(of: entry) }
            lines += earlier.map(Self.message)
            lines.append(.entry(entry))
            remaining = remaining.dropFirst(earlier.count)
        }
        return lines + remaining.map(Self.message)
    }

    /// Adds the replies and the reasons that came only in a receipt, as entries.
    private static func withEnds(of items: [QueueItem], in task: String, entries: [ThreadEntry]) -> [ThreadEntry] {
        ConversationItem.ordered(entries: entries, receipts: items.compactMap(\.finalReceipt)).map { item in
            switch item {
            case .entry(let entry): entry
            case .answer(let receipt):
                ThreadEntry(
                    id: "answer-" + receipt.id,
                    thread: task,
                    at: receipt.at,
                    kind: receipt.state == .done ? .reply : .reason,
                    text: receipt.note ?? "",
                    about: receipt.id
                )
            }
        }
    }
}

extension QueueItem {
    /// How it ended, when there is something to say of it.
    fileprivate var finalReceipt: Receipt? {
        guard let finishedAt else { return nil }
        switch stage {
        case .done(let reply) where !reply.isEmpty: return Receipt(id: id, state: .done, at: finishedAt, reply: reply)
        case .failed(let reason): return Receipt(id: id, state: .failed, at: finishedAt, reason: reason)
        case .toSend, .received, .working, .done, .discarded, .withdrawn: return nil
        }
    }
}

// MARK: - Their times

/// When each thing was said, moved later where it would come before what it follows.
private struct ConversationTimes {
    /// How long after something goes what follows it, in seconds.
    private static let step: TimeInterval = 0.001
    /// A question, its answer and what is said of the answer need the second one.
    private static let passes = 2

    private var entryDates: [String: Date]
    private var messageDates: [String: Date]

    init(entries: [ThreadEntry], messages: [QueueItem]) {
        entryDates = Dictionary(entries.map { ($0.id, $0.at) }) { first, _ in first }
        messageDates = Dictionary(messages.map { ($0.id, $0.instruction.createdAt) }) { first, _ in first }
        for _ in 0..<Self.passes {
            moveMessages(messages)
            moveEntries(entries)
        }
    }

    func date(of entry: ThreadEntry) -> Date { entryDates[entry.id] ?? .distantPast }

    func date(of message: QueueItem) -> Date { messageDates[message.id] ?? .distantPast }

    /// Puts each message after the one before it and after the question that it answers.
    private mutating func moveMessages(_ messages: [QueueItem]) {
        var last = Date.distantPast
        for message in messages {
            let question = message.instruction.answers.flatMap { entryDates[$0] }
            last = Self.latest(date(of: message), last, after: question)
            messageDates[message.id] = last
        }
    }

    /// Puts each entry after the one before it and after the message that it is about.
    private mutating func moveEntries(_ entries: [ThreadEntry]) {
        var last = Date.distantPast
        for entry in entries {
            let message = entry.about.flatMap { messageDates[$0] }
            last = Self.latest(date(of: entry), last, after: message)
            entryDates[entry.id] = last
        }
    }

    private static func latest(_ date: Date, _ last: Date, after origin: Date?) -> Date {
        max(date, last, origin.map { $0 + step } ?? .distantPast)
    }
}
#endif
