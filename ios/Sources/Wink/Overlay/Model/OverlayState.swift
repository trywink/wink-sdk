#if os(iOS)
import Combine
import Foundation
import WinkProtocol

/// What the overlay shows of the channel: its tasks, what was said in them, and how the connection is.
///
/// It is read again from Wink's folder and from the courier on each round (``refresh()``), and whenever something comes.
@MainActor
final class OverlayState: ObservableObject {
    // MARK: The overlay

    /// The tools are out of the picture that is being taken.
    @Published var isHidingTools = false
    /// The user hid the overlay.
    @Published var isHidden = false {
        didSet { updateTimer() }
    }
    /// There is something to erase.
    @Published var hasStrokes = false
    /// A finger is drawing, and the bar is out of its way until it lifts.
    @Published var isStroking = false

    // MARK: The tasks

    /// The tasks that are to send, in progress, or finished in the last 24 hours.
    @Published var items: [QueueItem] = []
    /// What the user wrote in the conversation of each task, by task, oldest first.
    @Published var messages: [String: [QueueItem]] = [:]
    /// What the agent said in the conversation of each task, by task, oldest first.
    @Published var entries: [String: [ThreadEntry]] = [:]
    @Published private(set) var resolved = ResolvedFollowUps()

    // MARK: The connection

    /// What the computer takes.
    @Published var handles = RelayHandles()
    @Published private(set) var isPairingRevoked = false
    @Published private(set) var canSend = true
    @Published private(set) var isOffline = false
    /// The light that shows.
    ///
    /// While the connection is checked, it is the last one that was confirmed.
    @Published var light: ChannelLight = .red
    @Published private(set) var inboxNotice: InboxNotice?
    /// Another channel is about to take the place of this one, whose files are deleted.
    let channelLeft = PassthroughSubject<Void, Never>()

    /// What asks for news while Wink shows.
    private(set) var timer: Timer?
    private var isWatching = false

    /// Forgets the ticks of this channel, and tells the overlay to forget the rest.
    func leaveChannel() {
        channelLeft.send()
        resolved.removeAll()
    }
}

// MARK: - The tasks

extension OverlayState {
    var toSend: [QueueItem] { items.filter(\.isToSend) }
    var inProgress: [QueueItem] { items.filter(\.isInProgress) }
    /// The newest first.
    var finished: [QueueItem] {
        items.filter(\.isFinished).sorted { ($0.finishedAt ?? .distantPast) > ($1.finishedAt ?? .distantPast) }
    }

    /// The tasks whose agent waits for an answer.
    var asking: [QueueItem] { items.filter { awaitedQuestion(in: $0) != nil } }

    /// How many tasks wait for the agent.
    ///
    /// One that is finished waits for the user, unless they wrote something else in it.
    var waitingCount: Int {
        items.filter { !$0.isFinished || pendingMessage(in: $0.id) != nil }.count
    }

    /// Returns a message that the agent has not finished with, in the conversation of a task.
    func pendingMessage(in id: String) -> QueueItem? {
        (messages[id] ?? []).first { !$0.isFinished }
    }

    /// Whether the agent is done with a task: neither at work, nor asking, nor with a message of the user's still to handle.
    ///
    /// Ticked before that, it would look finished while the agent goes on.
    func hasSettled(_ item: QueueItem) -> Bool {
        item.isFinished && pendingMessage(in: item.id) == nil
    }

    /// A receipt for either the task or a later message can say the agent is working.
    func workingIDs(in item: QueueItem) -> Set<String> {
        guard !isOffline, openQuestion(in: item.id) == nil else { return [] }
        let rows = [item] + (messages[item.id] ?? [])
        return Set(
            rows.compactMap { row in
                if case .working = row.stage { return row.id }
                return nil
            }
        )
    }

    /// Returns the question that the agent waits on: at work on the task or, with the task over, on a later message of its conversation.
    func awaitedQuestion(in item: QueueItem) -> ThreadEntry? {
        hasSettled(item) ? nil : openQuestion(in: item.id)
    }

    /// Returns the last question of a task that has no answer, nor any message after it.
    func openQuestion(in id: String) -> ThreadEntry? {
        let messages = messages[id] ?? []
        return (entries[id] ?? []).last { entry in
            guard entry.kind == .question else { return false }
            return !messages.contains { $0.instruction.answers == entry.id || $0.id > entry.id }
        }
    }
}

// MARK: - The follow-ups

extension OverlayState {
    /// The tasks with a conversation where something was said since the user last ticked them.
    ///
    /// Those whose agent asks something go first, and then the ones with the latest news.
    var followUps: [QueueItem] {
        let askingIDs = Set(asking.map(\.id))
        return
            items
            .filter { !$0.isToSend && hasConversation($0.id) && !resolved.contains($0.id, said: news(of: $0)) }
            .sorted { first, second in
                let isFirstAsking = askingIDs.contains(first.id)
                let isSecondAsking = askingIDs.contains(second.id)
                guard isFirstAsking == isSecondAsking else { return isFirstAsking }
                return latestID(in: first.id) > latestID(in: second.id)
            }
    }

    /// All the tasks that have been sent, in the order of the queue: the follow-ups, in progress, and finished.
    var conversations: [QueueItem] {
        let followUps = followUps
        let followUpIDs = Set(followUps.map(\.id))
        return followUps + (inProgress + finished).filter { !followUpIDs.contains($0.id) }
    }

    /// Ticks a task, which is not a follow-up until something new is said in it.
    func resolve(_ id: String) {
        guard let item = items.first(where: { $0.id == id }) else { return }
        resolved.insert(id, said: news(of: item))
    }

    /// Whether more was said in a task than its steps and its result.
    private func hasConversation(_ id: String) -> Bool {
        let hasMessages = !(messages[id] ?? []).isEmpty
        return hasMessages || (entries[id] ?? []).contains { $0.kind == .note || $0.kind == .question }
    }

    /// Returns the identifier of the last thing that was said in a task.
    ///
    /// They sort by time.
    private func latestID(in id: String) -> String {
        let saidIDs = (entries[id] ?? []).map(\.id) + (messages[id] ?? []).map(\.id)
        return saidIDs.max() ?? id
    }

    /// Returns what has been said in a task: by the agent, but for its steps, and by the user, and which of it is over.
    ///
    /// Each thing has a name of its own, which is saved with the ticks.
    private func news(of item: QueueItem) -> Set<String> {
        let entries = (entries[item.id] ?? []).filter { $0.kind != .step }
        let messages = messages[item.id] ?? []
        let ended = ([item] + messages).filter(\.hasResult)

        var names = Set(entries.map { "entry:\($0.id)" })
        names.formUnion(messages.map { "message:\($0.id)" })
        names.formUnion(ended.map { "end:\($0.id)" })
        return names
    }
}

// MARK: - Reading it again

extension OverlayState {
    private static let secondsBetweenRounds: TimeInterval = 4

    func startWatching() {
        refresh()
        isWatching = true
        updateTimer()
    }

    /// Sends what waits, asks for news, and reads the folder again.
    func refresh() {
        Task {
            if Startup.enabled { await Wink.courier.refresh() }
        }
        reload()
    }

    /// Reads the folder again, and how the connection is.
    func reload() {
        reloadTasks()
        reloadConnection()
        updateTimer()
    }

    private func reloadTasks() {
        let all = Wink.items()
        // A message that is to be sent again shows as a task.
        let items = all.filter { !$0.isMessage || Wink.courier.awaitsResend($0.id) }
        let messages = all.filter { $0.isMessage && !Wink.courier.awaitsResend($0.id) }
        let entries = Wink.entries()

        update(\.items, to: items)
        forgetTicks()
        update(\.messages, to: Dictionary(grouping: messages) { $0.instruction.thread ?? "" })
        update(\.entries, to: entries)
    }

    /// Forgets the ticks of the tasks that are gone from the queue.
    private func forgetTicks() {
        let goneIDs = resolved.ids.subtracting(items.map(\.id))
        if !items.isEmpty, !goneIDs.isEmpty { resolved.remove(goneIDs) }
    }

    private func reloadConnection() {
        let courier = Wink.courier
        // A pairing can be revoked after the computer has already said that it takes no more voice notes.
        update(\.isPairingRevoked, to: courier.pairing == .revoked)
        update(\.handles, to: courier.capabilities)

        let light = courier.resting ? (courier.knownLight ?? .checking) : courier.shownLight()
        update(\.light, to: light)
        let pair = Wink.shownPair
        let isLocalAndSilent = pair == nil && light == .red
        let notice = InboxNotice.current(
            pair: pair,
            light: light,
            lastSeen: isLocalAndSilent ? Wink.lastListened : nil,
            outdated: courier.link?.outdated == true,
            resting: courier.resting,
            checked: courier.knownPanel?.checked
        )
        update(\.inboxNotice, to: notice)

        update(\.canSend, to: Wink.canSend)
        update(\.isOffline, to: Wink.isOffline)
    }

    /// Changes a property only when its value is another one: each change draws the views again.
    private func update<Value: Equatable>(_ property: ReferenceWritableKeyPath<OverlayState, Value>, to value: Value) {
        if self[keyPath: property] != value { self[keyPath: property] = value }
    }

    /// Asks for news every few seconds while Wink shows.
    ///
    /// Hidden, it does only while something waits here that can go: what comes arrives by itself.
    private func updateTimer() {
        let hasSomethingToGo = Wink.courier.link?.reached == true && toSend.contains { !$0.isAtLimit }
        guard isWatching, !isHidden || hasSomethingToGo else {
            timer?.invalidate()
            timer = nil
            return
        }
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: Self.secondsBetweenRounds, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refresh() }
        }
    }
}

extension QueueItem {
    /// The agent finished it, or said that it could not.
    fileprivate var hasResult: Bool {
        switch stage {
        case .done, .failed: true
        case .toSend, .received, .working, .discarded, .withdrawn: false
        }
    }

    /// It waits for the plan to let it go.
    fileprivate var isAtLimit: Bool {
        if case .limit? = notice { return true }
        return false
    }
}
#endif
