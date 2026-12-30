#if os(iOS)
import SwiftUI

/// The conversation of a task: the task, what was said in it, and where to write more.
///
/// The arrows of its header, or a swipe, go to the next task or to the last.
struct ConversationCard: View {
    @ObservedObject var model: OverlayModel
    @ObservedObject var voice: VoiceRecorder
    @ObservedObject var state: OverlayState
    let item: QueueItem
    @FocusState var isWriting: Bool
    /// The options picked so far, by question.
    @State var picked: [String: Set<Int>] = [:]
    /// The follow-up that was just ticked, which shows it for a moment before the next one comes.
    @State var tickedID: String?
    /// Whether the last change was to a later task, which comes in from the end.
    @State private var isGoingForward = true
    /// When the task last changed, as UIKit and SwiftUI both see a swipe on the reply.
    @State private var lastChange = Date.distantPast
    @State private var threadHeight: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reducesMotion

    /// There is room only for the header and the composer.
    var isCompact: Bool {
        let room = (model.keyboardTop ?? model.stage.height) - model.insets.top
        return !voice.isTakingNote && room < 250
    }

    var body: some View {
        VStack(alignment: .leading, spacing: isCompact ? 2 : 16) {
            header
            ZStack(alignment: .topLeading) {
                thread
                    .id(item.id)
                    .transition(slide)
            }
            // The one that goes out must not show under the card while it takes the height of the next.
            .clipped()
            .frame(height: isCompact ? 0 : nil)
            .accessibilityHidden(isCompact)
            if takesMessages {
                ConversationComposer(
                    model: model,
                    replies: model.replies,
                    voice: voice,
                    state: state,
                    item: item,
                    isCompact: isCompact,
                    isWriting: $isWriting
                )
            }
        }
        .padding(isCompact ? 4 : 20)
        .elevated(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .simultaneousGesture(swipe)
        .onReceive(model.steps) { go($0) }
        // On a Mac no keyboard comes up over what there is to read.
        .task(id: item.id) { if Platform.isMac, takesMessages { isWriting = true } }
        .onChange(of: state.openQuestion(in: item.id)?.id, initial: true) { model.markAsSeen(state.openQuestion(in: item.id)) }
    }

    private var takesMessages: Bool {
        item.stage != .withdrawn && item.notice != .expired && !item.offersDiscard
    }
}

// MARK: - From a task to another

extension ConversationCard {
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 24).onEnded { value in
            let distance = value.translation
            guard abs(distance.width) > 50, abs(distance.width) > abs(distance.height) * 1.5 else { return }
            go(distance.width < 0 ? 1 : -1)
        }
    }

    private var slide: AnyTransition {
        if reducesMotion { return .opacity }
        let distance: CGFloat = isGoingForward ? 24 : -24
        return .asymmetric(
            insertion: .offset(x: distance).combined(with: .opacity),
            removal: .offset(x: -distance).combined(with: .opacity)
        )
    }

    /// Goes some tasks further in the list, or back.
    func go(_ step: Int) {
        guard !voice.isTakingNote else { return }
        let tasks = state.conversations
        guard let index = tasks.firstIndex(where: { $0.id == item.id }), tasks.indices.contains(index + step),
            Date().timeIntervalSince(lastChange) > 0.3
        else { return }
        lastChange = Date()
        isGoingForward = step > 0
        let nextID = tasks[index + step].id
        // On the next turn, so that the task that goes out knows the way too.
        Task { @MainActor in
            withAnimation(.easeOut(duration: 0.15)) { model.openConversation(nextID) }
        }
    }

    /// Ticks this follow-up, and opens the next one, or the queue when there are no more.
    func resolve() {
        let id = item.id
        let idsBefore = state.followUps.map(\.id)
        withAnimation(.easeOut(duration: 0.15)) { tickedID = id }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(300))
            state.resolve(id)
            let pendingIDs = state.followUps.map(\.id)
            let laterIDs = idsBefore.drop { $0 != id }.dropFirst()
            lastChange = Date()
            isGoingForward = true
            if let nextID = laterIDs.first(where: pendingIDs.contains) ?? pendingIDs.first {
                withAnimation(.easeOut(duration: 0.15)) { model.openConversation(nextID) }
            } else {
                model.backToQueue()
            }
            tickedID = nil
        }
    }
}

// MARK: - What was said

extension ConversationCard {
    /// The whole thread, whose bottom is its end.
    ///
    /// With a mark any higher than that, the keyboard would hide the end.
    private static let end = "end"

    /// As tall as what it has, as far as there is room, and then it scrolls.
    private var thread: some View {
        let lines = ConversationLine.lines(
            of: item,
            entries: state.entries[item.id] ?? [],
            messages: state.messages[item.id] ?? []
        )
        let working = state.workingIDs(in: item)
        let step = lines.last.flatMap { line -> String? in
            guard case .entry(let entry) = line, entry.kind == .step, !entry.text.isEmpty,
                working.contains(entry.about ?? item.id)
            else { return nil }
            return entry.id
        }
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    task
                    ForEach(lines) { line in
                        switch line {
                        case .entry(let entry): self.entry(entry, isWorking: entry.id == step)
                        case .message(let message): self.message(message)
                        }
                    }
                    if Wink.canQueueReply && takesMessages {
                        ConversationStep(text: L("Offline"))
                    } else if !working.isEmpty && step == nil {
                        ConversationStep(text: L("the agent is working").capitalizedFirst, isWorking: true)
                    }
                    ending
                    ConversationRetry(model: model, voice: voice, state: state, task: item, row: item)
                }
                .padding(.vertical, 2)
                .id(Self.end)
                .onGeometryChange(for: CGFloat.self, of: \.size.height) { threadHeight = $0 }
            }
            .scrollIndicators(.hidden)
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.immediately)
            .frame(maxHeight: threadHeight)
            .onChange(of: lines.count) { withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo(Self.end, anchor: .bottom) } }
            .onChange(of: model.sentReplyCount) { proxy.scrollTo(Self.end, anchor: .bottom) }
        }
    }

    @ViewBuilder private var ending: some View {
        switch item.stage {
        case .withdrawn: ConversationStep(text: L("Withdrawn"))
        case .discarded: ConversationStep(text: L("Discarded"), isFailure: true)
        case .toSend, .received, .working, .done, .failed: EmptyView()
        }
    }
}
#endif
