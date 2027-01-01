import Foundation
import WinkProtocol

/// How a round goes over the outbox: what goes, and in which order.
extension Courier {
    /// How many tasks a device may have open.
    ///
    /// The one after them waits for another to end.
    private static let maximumOpenTaskCount = 20

    /// One look at the outbox, from the oldest to the newest.
    private struct Pass {
        /// Those that are still to be looked at.
        var pending: ArraySlice<String>
        /// Those that the computer has or that are over.
        ///
        /// They were when the pass began.
        let settled: Set<String>
        var openTaskCount: Int
        /// Conversations with one that is going or waits to try again: what follows it there keeps its place.
        var busyConversations: Set<String>
        /// Those that wait for the one that they follow, by it.
        ///
        /// Identifiers made in the same second sort by chance, so an answer can come before what it answers.
        var followers: [String: [String]] = [:]
        /// Those with files that wait for the one going.
        var queued: Set<String> = []
    }

    /// An instruction of the outbox when its turn comes.
    private struct Draft {
        let id: String
        let document: CourierRecord.Document
        /// The bytes that last went, or nil when none did.
        let sent: Data?

        var instruction: Instruction { document.instruction }
        /// The one that it answers or changes.
        var parent: String? { instruction.thread ?? instruction.refersTo }
        var conversation: String { parent ?? id }
        var hasFiles: Bool { instruction.attachments?.isEmpty == false }
        /// Whether it is a task that the other side does not have.
        var opensTask: Bool { sent == nil && instruction.effectiveKind == .instruction }
    }

    /// What to do with a draft.
    private enum Turn {
        case go
        /// Nothing in this round.
        case stay
        /// It goes after the one that it follows, once that one has gone.
        case follow(String)
        /// It waits to try again, and those after it in its conversation with it.
        case holdConversation
    }

    /// Sends, changes and withdraws what waits, each once at most.
    func deliver(_ transport: any WinkTransport) async {
        if pairing == .unpaired || pairing == .revoked { return }
        let now = retryNow()
        videoPresenceDeadlines = videoPresenceDeadlines.filter { $0.value > now }

        await retryTakenCorrections(transport)
        var pass = beginPass()
        while let id = pass.pending.popFirst() {
            guard !pass.settled.contains(id), !record.contains(id, in: Self.acceptedEdit),
                let document = record.document(of: id)
            else { continue }
            // Expiry may have been deferred because its recovery write failed.
            if let expiry = record.date(of: id, in: .expiry), expiry <= now.addingTimeInterval(clockOffset) { continue }
            let draft = Draft(id: id, document: document, sent: record.data(of: id, in: .sent))
            guard !handing.contains(id) else {
                if draft.opensTask { pass.openTaskCount += 1 }
                continue
            }
            switch await turn(of: draft, in: pass, by: transport) {
            case .go: await go(draft, in: &pass, by: transport)
            case .stay: break
            case .follow(let parent): pass.followers[parent, default: []].append(id)
            case .holdConversation: pass.busyConversations.insert(draft.conversation)
            }
        }
        if pass.queued != queued {
            queued = pass.queued
            activityChanged()
        }
        await deliverWithdrawals(transport)
    }

    private func beginPass() -> Pass {
        let over = Set(record.ids(in: .done)).union(record.ids(in: .failed))
        // Identifiers made in the same second sort by chance, so those going are known before the first one is looked at.
        let going = handing.compactMap { id in record.instruction(id).map { $0.thread ?? $0.refersTo ?? id } }
        return Pass(
            pending: record.deliveryOrder()[...],
            settled: over.union(record.ids(in: .received)).union(record.ids(in: .renamed)),
            openTaskCount: openTaskCount(over: over),
            busyConversations: Set(going)
        )
    }

    /// Counts the tasks that the other side took and has not let go, but those that are over.
    private func openTaskCount(over: Set<String>) -> Int {
        let now = Date().addingTimeInterval(clockOffset)
        let openTasks = record.ids(in: .sent).filter { id in
            let openUntil = record.date(of: id, in: .openUntil) ?? .distantFuture
            return !over.contains(id) && openUntil > now && !record.contains(id, in: .ended)
                && record.instruction(id)?.effectiveKind == .instruction
        }
        return openTasks.count
    }
}

// MARK: - Whose turn it is

extension Courier {
    /// Chooses what to do with a draft, and notes when it waits for others to end.
    private func turn(of draft: Draft, in pass: Pass, by transport: any WinkTransport) async -> Turn {
        let id = draft.id
        if record.isWithdrawn(id) || draft.document.bytes == draft.sent { return .stay }
        if record.contains(id, inAnyOf: .ended, .expired) { return .stay }
        let queuedReply = draft.sent == nil && isQueuedReply(draft.instruction)
        if isHeldBack(id) {
            // Recover a pending retry on launch. Quota and capacity holds still let unrelated text through.
            guard queuedReply, !record.contains(id, inAnyOf: .cap, .waiting),
                let until = record.date(of: id, in: .notBefore)
            else { return .stay }
            nextQueuedReply = max(nextQueuedReply, until)
            scheduleWake(at: nextQueuedReply.addingTimeInterval(clockOffset))
            return .holdConversation
        }
        // A reply written during a cut stays local until both ends are back.
        if queuedReply {
            if networkDown || !isConnected { return .holdConversation }
            if handing.contains(where: { record.instruction($0).map(isQueuedReply) == true }) { return .holdConversation }
            if retryNow() < nextQueuedReply {
                scheduleWake(at: nextQueuedReply.addingTimeInterval(clockOffset))
                return .holdConversation
            }
        }
        if waitsForPresence(id) { return .holdConversation }
        if let parent = draft.parent, WinkProtocol.isValidID(parent) {
            let turn = turn(of: draft, after: parent)
            guard case .go = turn else { return turn }
        }
        if waitsForRoom(draft, in: pass) {
            noteWaiting(id)
            return .stay
        }
        clearWaiting(id)
        if draft.instruction.effectiveKind != .cancellation, pass.busyConversations.contains(draft.conversation) { return .stay }
        // A shared wake only remembers the earliest deadline. Re-arm later holds on each pass.
        if #available(macOS 26, iOS 26, *), let relay = transport as? RelayDevice {
            guard let date = await relay.backoff.wait(of: id), date > retryNow() else { return .go }
            scheduleWake(at: date.addingTimeInterval(clockOffset))
            return .holdConversation
        }
        return await transport.holds(id) ? .holdConversation : .go
    }

    /// Replies submitted to the local outbox on a linked channel during a cut.
    func isQueuedReply(_ instruction: Instruction) -> Bool {
        instruction.thread != nil && usesRelay && record.contains(instruction.id, in: .madeOffline)
    }

    /// Chooses whether a draft goes after the one that it follows.
    ///
    /// It ends with one that ended, and waits for one still to go.
    private func turn(of draft: Draft, after parent: String) -> Turn {
        let id = draft.id
        if followsRejected(draft.instruction) {
            fail(id)
            return .stay
        }
        if record.contains(parent, in: .ended) {
            record.add(id, to: .ended)
            return .stay
        }
        if record.isWithdrawn(parent) { return .stay }
        let isOnThisDevice = record.instruction(parent) != nil
        if record.contains(parent, inAnyOf: .sent, .received) || !isOnThisDevice { return .go }
        if record.contains(parent, in: .tooOld) { return .stay }
        guard record.contains(parent, in: .failed) else { return .follow(parent) }
        fail(id, isExpired: record.contains(parent, in: .expired))
        return .stay
    }

    /// Whether a video waits to know what the computer opens.
    ///
    /// The round comes back to it when its time is up.
    private func waitsForPresence(_ id: String) -> Bool {
        guard let deadline = videoPresenceDeadlines[id], deadline > retryNow() else { return false }
        scheduleWake(at: deadline.addingTimeInterval(clockOffset))
        return true
    }

    /// Whether there is no room yet for one that the other side does not have.
    private func waitsForRoom(_ draft: Draft, in pass: Pass) -> Bool {
        guard draft.sent == nil else { return false }
        let hasNoTaskLeft = draft.opensTask && pass.openTaskCount >= Self.maximumOpenTaskCount
        let hasNoRoomForFiles = draft.hasFiles && noRoomUntil > retryNow()
        return hasNoTaskLeft || hasNoRoomForFiles
    }

    private func noteWaiting(_ id: String) {
        guard !record.contains(id, in: .waiting) else { return }
        record.add(id, to: .waiting)
        changed()
    }

    private func clearWaiting(_ id: String) {
        guard record.contains(id, inAnyOf: .waiting, .cap) else { return }
        record.remove(id, from: .waiting, .cap)
        changed()
    }
}

// MARK: - Going

extension Courier {
    private func go(_ draft: Draft, in pass: inout Pass, by transport: any WinkTransport) async {
        if draft.hasFiles {
            pass.busyConversations.insert(draft.conversation)
            goWithFiles(draft, in: &pass, by: transport)
        } else {
            await goAlone(draft, in: &pass, by: transport)
        }
    }

    /// Starts sending one with files, or leaves it in line while another one goes.
    private func goWithFiles(_ draft: Draft, in pass: inout Pass, by transport: any WinkTransport) {
        if upload != nil {
            pass.queued.insert(draft.id)
        } else if !uploaded.contains(draft.id) || requested.contains(draft.id) {
            if draft.opensTask { pass.openTaskCount += 1 }
            startUpload(draft.id, transport)
        }
    }

    /// Sends one with no files, and looks again at what its answer unlocks.
    private func goAlone(_ draft: Draft, in pass: inout Pass, by transport: any WinkTransport) async {
        let id = draft.id
        switch await hand(id, to: transport) {
        case .accepted?:
            if draft.opensTask { pass.openTaskCount += 1 }
            // What was first handed went, and it has changed since: the change goes now. An edit is never looked at twice.
            if draft.sent == nil, let sent = record.data(of: id, in: .sent), sent != draft.document.bytes, !record.wasReceived(id) {
                pass.pending.append(id)
            }
            pass.pending += pass.followers.removeValue(forKey: id) ?? []
        case .refused(let refusal)?:
            if refusal.reason == .tooManyOpen { pass.openTaskCount = Self.maximumOpenTaskCount }
            if refusal.code == Refusal.Code.retryingAlone { pass.busyConversations.insert(draft.conversation) }
        case .taken?, .newID?, .gone?, .unreachable?, nil:
            break
        }
    }
}
