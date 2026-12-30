#if os(iOS)
import SwiftUI

/// The bubble of what the agent says.
struct AgentBubble<Content: View>: View {
    /// What a bubble leaves free at the other side.
    static var freeWidth: CGFloat { 36 }

    /// It waits for an answer, and has an edge.
    var isOpen = false
    @ViewBuilder let content: Content

    private let shape = UnevenRoundedRectangle(
        topLeadingRadius: 18,
        bottomLeadingRadius: 6,
        bottomTrailingRadius: 18,
        topTrailingRadius: 18,
        style: .continuous
    )

    var body: some View {
        HStack(spacing: 0) {
            content
                .padding(.vertical, 10)
                .padding(.horizontal, 14)
                .background(Theme.surface, in: shape)
                .overlay { if isOpen { shape.strokeBorder(Theme.accent, lineWidth: 1) } }
            Spacer(minLength: Self.freeWidth)
        }
    }
}

/// Only the current step spins.
struct ConversationStep: View {
    let text: String
    var isFailure = false
    var isWorking = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if isWorking {
                Spinner()
                    .alignmentGuide(.firstTextBaseline) { $0.height / 2 + 3.5 }
            } else {
                Circle()
                    .fill(isFailure ? Theme.accent : Theme.iconMuted)
                    .frame(width: 5, height: 5)
                    .alignmentGuide(.firstTextBaseline) { $0.height / 2 + 3.5 }
            }
            Text(Markdown.plainWords(of: text))
                .typeset(.step)
                .foregroundStyle(isFailure ? Theme.accentText : Theme.text2)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 6)
    }
}

/// The reply that ends a task, with «Copy» and «Reply».
struct ConversationAnswer: View {
    let text: String
    /// Goes to the next task or to the last, after a swipe on the text.
    let go: (Int) -> Void
    /// Puts the cursor in the composer.
    let reply: () -> Void
    @State private var wasCopied = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        VStack(alignment: .leading, spacing: 6) {
            Text(L("Answer"))
                .typeset(.caption)
                .foregroundStyle(Theme.text2)
            AgentText(text: text, go: go)
                .padding(.vertical, 10)
                .padding(.horizontal, 14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.surface, in: shape)
                .overlay(shape.strokeBorder(Theme.border, lineWidth: 1))
            HStack(spacing: 0) {
                // Its icon is in line with the edge of the reply.
                copyButton.padding(.leading, -10)
                Spacer(minLength: 8)
                replyButton
            }
        }
    }

    private var copyButton: some View {
        Button {
            UIPasteboard.general.string = text
            wasCopied = true
            Task {
                try? await Task.sleep(for: .seconds(1.5))
                wasCopied = false
            }
        } label: {
            HStack(spacing: 6) {
                Icon(name: wasCopied ? "check" : "copy", size: 18, stroke: 2.2)
                Text(wasCopied ? L("Copied") : L("Copy")).typeset(.buttonSm).lineLimit(1)
            }
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 10)
            .frame(height: 36)
            .contentShape(Rectangle())
            .touchArea(CGSize(width: 80, height: 36))
        }
        .buttonStyle(.plain)
    }

    private var replyButton: some View {
        Button(action: reply) {
            Text(L("Reply"))
                .typeset(.buttonSm)
                .foregroundStyle(Theme.accentText)
                .fixedSize()
                .touchArea(CGSize(width: 60, height: 20))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("wink.reply")
    }
}

/// What can be done with a task or a message that failed or was given up: discard it, or send it again.
struct ConversationRetry: View {
    let model: OverlayModel
    @ObservedObject var voice: VoiceRecorder
    @ObservedObject var state: OverlayState
    let task: QueueItem
    /// The task itself, or a message of it.
    let row: QueueItem

    var body: some View {
        switch row.stage {
        case .failed, .discarded: action
        case .toSend, .received, .working, .done, .withdrawn: EmptyView()
        }
    }

    @ViewBuilder private var action: some View {
        if row.offersDiscard {
            DiscardRejectedButton(item: row)
                .disabled(voice.isBusy)
                .accessibilityIdentifier("wink.conversation-discard-media")
        } else if row.offersRetry {
            RetryButton(model: model, state: state, item: row, identifier: "wink.conversation-retry", isBusy: voice.isBusy)
        } else if waitsForTask {
            Text(L("Retry the original task first."))
                .typeset(.caption)
                .foregroundStyle(Theme.text2)
        }
    }

    /// Whether it is a message that can only go after its task is sent again.
    private var waitsForTask: Bool {
        guard row.isMessage, case .failed = task.stage else { return false }
        return task.offersRetry && !Wink.courier.canFollow(row.instruction.thread)
    }
}
#endif
