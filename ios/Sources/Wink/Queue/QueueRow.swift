#if os(iOS)
import SwiftUI
import WinkProtocol

/// A row of the inbox: what the task is, how it goes, and what can be done with it now.
///
/// A tap opens the card to change one that is to send, and the conversation of any other. A long press, or a secondary click on a Mac,
/// shows «Edit» and «Cancel».
struct QueueRow: View {
    let item: QueueItem
    /// The question that its agent waits on.
    let question: ThreadEntry?
    /// In a follow-up that is over, the message that the agent has not finished.
    let pending: QueueItem?
    let light: ChannelLight
    @ObservedObject var model: OverlayModel
    let isShowingActions: Bool
    /// Ticks it, when it is a follow-up.
    let resolve: (() -> Void)?
    let toggleActions: () -> Void

    private let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                leading
                words
                trailing
            }
            if isMoving { Sweep().padding(.top, 10) }
            if isShowingActions { actions.padding(.top, 12) }
        }
        .padding(12)
        .contentShape(shape)
        .background {
            shape.fill(Theme.surface)
                .onTapGesture { open() }
                .accessibilityHidden(true)
        }
        .onLongPressGesture(minimumDuration: 0.4) { if !item.isFinished { toggleActions() } }
        .modifier(ActionsOnMac { if !item.isFinished { toggleActions() } })
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: L("Edit")) { if item.isToSend { model.edit(item) } }
        .accessibilityAction(named: L("Conversation")) { if !item.isToSend { model.openConversation(item.id) } }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: item.inboxTitle)
                .typeset(.itemTitle)
                .foregroundStyle(Theme.text)
                .lineLimit(2)
            Text(subtitle)
                .typeset(.caption)
                .foregroundStyle(Theme.text2)
                .lineLimit(current.notice == nil ? 2 : nil)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .onTapGesture { open() }
    }

    func open() {
        if item.isToSend { model.edit(item) } else { model.openConversation(item.id) }
    }
}

// MARK: - How it goes

extension QueueRow {
    /// What the row tells of: the message that is not finished, or the task.
    var current: QueueItem { pending ?? item }

    /// Whether an agent is on it, and does not wait for the user.
    private var isMoving: Bool { item.isInProgress && question == nil && !waitsForAgent(item) }

    /// Whether the computer has it and no agent is there to take it, so it must not look in progress.
    func waitsForAgent(_ item: QueueItem) -> Bool {
        item.stage == .received && light.showsLamp(for: .received)
    }
}

// MARK: - Its buttons

/// Shows the actions with a secondary click, as on the web.
private struct ActionsOnMac: ViewModifier {
    let show: () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 26, *), Platform.isMac {
            content.gesture(SecondaryClick(action: show))
        } else {
            content
        }
    }
}

extension QueueRow {
    /// «Edit» and «Cancel».
    ///
    /// When the computer has it already, a correction or a cancellation goes after it.
    private var actions: some View {
        HStack(spacing: 8) {
            action("draw", L("Edit"), "wink.edit") { model.edit(item) }
            action("close", L("Cancel"), "wink.cancel") { model.cancel(item) }
            Spacer(minLength: 0)
        }
    }

    private func action(_ icon: String, _ title: String, _ identifier: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            SmallButton(icon: icon, title: title, kind: .plain)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
#endif
