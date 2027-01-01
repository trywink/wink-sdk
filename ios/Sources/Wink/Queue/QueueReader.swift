#if os(iOS)
import Foundation
import WinkProtocol

/// Reads the rows of the queue from the record of the courier.
///
/// There is a row for each instruction to send or in progress, and for each one that ended in the last day.
@MainActor
struct QueueReader {
    private let courier: Courier
    private let now: Date
    private let received: Set<String>
    private let working: Set<String>
    private let done: Set<String>
    private let failed: Set<String>
    /// Those that were sent from outside the app.
    private let outsideIDs: Set<String>
    /// The instructions, the oldest first, each in the conversation where it shows.
    private let instructions: [Instruction]
    private let pendingOriginals: Set<String>
    /// What each retry repeats, or nil when it cannot be read.
    private let retries: [String: String]?
    /// The tasks that have a conversation.
    private let conversationIDs: Set<String>

    init(courier: Courier, now: Date) {
        let record = courier.record
        self.courier = courier
        self.now = now
        received = Set(record.ids(in: .received))
        working = Set(record.ids(in: .working))
        done = Set(record.ids(in: .done))
        failed = Set(record.ids(in: .failed))

        var pending = Set<String>()
        let sentHere = Self.sentHere(from: courier, taken: received.union(done), pending: &pending)
        pendingOriginals = pending
        let outside = Self.sentFromOutside(courier, besides: sentHere)
        outsideIDs = Set(outside.map(\.id))

        let all = (sentHere + outside).sorted { $0.id < $1.id }
        retries = courier.retries(in: all)
        instructions = Self.moved(all, after: retries ?? [:], by: courier)
        conversationIDs = Set((instructions + courier.history.values.compactMap { $0 }).compactMap(\.thread))
    }

    func items() -> [QueueItem] {
        instructions.filter { courier.history[$0.id] == nil }.compactMap(item)
    }
}

// MARK: - The instructions

extension QueueReader {
    /// The instructions that the computer has, which no longer change: each one is read once.
    private static var known: [String: Instruction] = [:]

    /// Returns the instructions of the outbox that are not over for good, but for the tests of the connection.
    private static func sentHere(from courier: Courier, taken: Set<String>, pending: inout Set<String>) -> [Instruction] {
        let roundTripIDs = courier.roundTripIDs
        let ids = courier.record.ids(in: .outbox).filter { !roundTripIDs.contains($0) && courier.history[$0] == nil }
        return ids.sorted().compactMap { id in
            // One that the computer does not have can still be edited.
            if taken.contains(id), let instruction = known[id] { return instruction }
            var instruction: Instruction
            if let current = Wink.instruction(id) {
                instruction = current
            } else {
                // A late receipt can confirm a retry after rewrite removed its manifest.
                let record = courier.record
                guard !record.hasManifest(id), !record.isWithdrawn(id),
                    let saved = record.document(of: id, in: .sent) ?? record.document(of: id, in: .handed),
                    saved.instruction.id == id, let original = saved.instruction.retryOf
                else { return nil }
                // Before acknowledgement, block another retry without offering a manifestless row for editing.
                guard taken.contains(id) else {
                    if record.wasHanded(id), !record.contains(id, in: .ended) { pending.insert(original) }
                    return nil
                }
                instruction = saved.instruction
            }
            // The wire date is precise to a second. Show local replies in their original order, also after a restart.
            if instruction.thread != nil, let date = courier.record.queuedAt(id) {
                instruction.createdAt = date
            }
            if taken.contains(id) { known[id] = instruction }
            return instruction
        }
    }

    private static func sentFromOutside(_ courier: Courier, besides sentHere: [Instruction]) -> [Instruction] {
        let pastIDs = courier.history.compactMap { id, instruction in instruction == nil ? nil : id }
        let excludedIDs = courier.roundTripIDs.union(sentHere.map(\.id)).union(pastIDs)
        return Wink.fromOutside().filter { !excludedIDs.contains($0.id) }
    }

    /// Puts the messages for a task that was sent again in the conversation of its retry.
    private static func moved(_ instructions: [Instruction], after retries: [String: String], by courier: Courier) -> [Instruction] {
        guard !retries.isEmpty else { return instructions }
        return instructions.map { instruction in
            guard instruction.thread != nil else { return instruction }
            var moved = instruction
            moved.thread = courier.conversation(of: instruction, after: retries)
            return moved
        }
    }
}

// MARK: - The rows

extension QueueReader {
    /// Returns the row of an instruction, or nil when it no longer has one.
    private func item(_ instruction: Instruction) -> QueueItem? {
        let id = instruction.id
        if courier.record.contains(id, in: .ended) { return withdrawnItem(instruction) }
        if done.contains(id) || failed.contains(id) { return finishedItem(instruction) }
        if working.contains(id) || received.contains(id) || outsideIDs.contains(id) { return takenItem(instruction) }
        return QueueItem(
            instruction: instruction,
            stage: .toSend,
            finishedAt: nil,
            notice: courier.notice(id, now: now),
            activity: courier.activity(id)
        )
    }

    private func withdrawnItem(_ instruction: Instruction) -> QueueItem? {
        let id = instruction.id
        if failed.contains(id), courier.record.wasRejected(id) || courier.followsRejected(instruction) {
            // Discard ends delivery locally. Keep a way into the conversation until its remaining replies are dealt with.
            guard conversationIDs.contains(id),
                instructions.contains(where: { $0.thread == id && !courier.record.contains($0.id, in: .ended) })
            else { return nil }
        }
        let date = courier.record.modificationDate(of: id, in: .ended) ?? instruction.createdAt
        return isListed(since: date) ? QueueItem(instruction: instruction, stage: .withdrawn, finishedAt: date) : nil
    }

    private func finishedItem(_ instruction: Instruction) -> QueueItem? {
        let id = instruction.id
        let end = end(of: id)
        guard courier.awaitsResend(id) || isListed(since: end.date) else { return nil }
        // Its retry stands for it, unless there is a conversation under it.
        if case .failed = end.stage, wasRetried(id), !conversationIDs.contains(id) { return nil }
        let isExpired = failed.contains(id) && courier.notice(id, now: now) == .expired
        return QueueItem(
            instruction: instruction,
            stage: isExpired ? .failed(DeliveryNotice.expired.text) : end.stage,
            finishedAt: end.date,
            notice: isExpired ? .expired : nil,
            isRetryBlocked: isRetryBlocked(id)
        )
    }

    /// Returns the row of one that the computer has, which is given up when there is no news of it for a day.
    private func takenItem(_ instruction: Instruction) -> QueueItem? {
        let id = instruction.id
        let record = courier.record
        let news = [record.modificationDate(of: id, in: .working), record.modificationDate(of: id, in: .received)]
        let givenUpAt = (news.compactMap { $0 }.max() ?? now).addingTimeInterval(Courier.maximumSilence)
        guard now >= givenUpAt else {
            let stage: QueueItem.Stage = working.contains(id) ? .working(record.note(of: id, in: .working)) : .received
            return QueueItem(instruction: instruction, stage: stage, finishedAt: nil)
        }
        guard isListed(since: givenUpAt), !wasRetried(id) || conversationIDs.contains(id) else { return nil }
        return QueueItem(instruction: instruction, stage: .discarded, finishedAt: givenUpAt, isRetryBlocked: isRetryBlocked(id))
    }

    /// Whether one that ended then is still in the queue.
    private func isListed(since end: Date) -> Bool {
        now.timeIntervalSince(end) < Courier.finishedLifetime
    }

    private func wasRetried(_ id: String) -> Bool { retries?[id] != nil }

    private func isRetryBlocked(_ id: String) -> Bool { retries == nil || wasRetried(id) || pendingOriginals.contains(id) }
}

// MARK: - How it ended

extension QueueReader {
    /// Returns how an instruction ended, and removes the receipts that no longer count.
    ///
    /// The computer cannot remove files of this device. One that ended may still have its step, or two ends: the later one counts.
    private func end(of id: String) -> (stage: QueueItem.Stage, date: Date) {
        let record = courier.record
        let doneAt = done.contains(id) ? record.modificationDate(of: id, in: .done) ?? .distantPast : .distantPast
        let failedAt = failed.contains(id) ? record.modificationDate(of: id, in: .failed) ?? .distantPast : .distantPast
        let isDone = done.contains(id) && (!failed.contains(id) || doneAt >= failedAt)

        if working.contains(id) { record.remove(id, from: .working) }
        if done.contains(id), failed.contains(id) { record.remove(id, from: isDone ? .failed : .done) }
        return isDone ? (.done(record.note(of: id, in: .done)), doneAt) : (.failed(reason(of: id)), failedAt)
    }

    /// Returns why an instruction failed: in the words of Wink when the computer gave a code, or as the agent said it.
    private func reason(of id: String) -> String {
        let text = courier.record.note(of: id, in: .failed)
        guard let reason = courier.record.reason(of: id) else { return text }
        return Receipt(id: id, state: .failed, reason: text, code: reason.code, detail: reason.detail).said
    }
}
#endif
