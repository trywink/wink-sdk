#if os(iOS)
import SwiftUI
import WinkProtocol

/// A question of the agent, with its options.
///
/// A tap on an option sends it. When the question takes several, a tap picks one and «Send» sends them all.
struct ConversationQuestion: View {
    let question: ThreadEntry
    let isOpen: Bool
    /// The options that were picked, or those that the answer chose.
    let marked: Set<Int>
    let choose: (Int) -> Void
    let sendPicked: () -> Void
    /// Goes to the next task or to the last, after a swipe on the text.
    let go: (Int) -> Void

    private var takesSeveral: Bool { question.multiple == true }

    var body: some View {
        AgentBubble(isOpen: isOpen) {
            VStack(alignment: .leading, spacing: 0) {
                if let header = question.header, !header.isEmpty {
                    Text(header)
                        .textCase(.uppercase)
                        .typeset(.overline)
                        .foregroundStyle(Theme.accentText)
                        .padding(.bottom, 2)
                }
                AgentText(text: question.text, go: go)
                if let options = question.options, !options.isEmpty {
                    choices(options).padding(.top, 10)
                }
            }
        }
    }

    private func choices(_ options: [String]) -> some View {
        Flow(spacing: 8) {
            ForEach(Array(options.enumerated()), id: \.offset) { index, label in
                OptionPill(label: label, takesSeveral: takesSeveral, isOpen: isOpen, isMarked: marked.contains(index)) { choose(index) }
                    .disabled(!takesSeveral && !Wink.canReply && !Wink.isOffline)
            }
            if takesSeveral, isOpen {
                if Wink.isOffline && !Wink.canQueueReply { OfflineButton(isCompact: true) } else { sendButton }
            }
        }
    }

    private var sendButton: some View {
        let isEnabled = !marked.isEmpty && Wink.canReply
        let color = isEnabled ? Theme.onAccent : Theme.text2
        return Button(action: sendPicked) {
            HStack(spacing: 6) {
                Icon(name: "send", size: 18, color: color, stroke: 2.2)
                Text(L("Send")).typeset(.buttonSm).lineLimit(1)
            }
            .foregroundStyle(color)
            .padding(.leading, 10)
            .padding(.trailing, 14)
            .frame(height: 36)
            .background(isEnabled ? Theme.accent : Theme.surface2, in: Capsule())
            .fixedSize()
            .touchArea(CGSize(width: 44, height: 36))
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
        .accessibilityIdentifier("wink.talk-answer")
    }
}

/// An option of a question, with a box to tick when several can be picked.
private struct OptionPill: View {
    private struct Style {
        let fill: Color
        let edge: Color
        let ink: Color
    }

    let label: String
    let takesSeveral: Bool
    let isOpen: Bool
    let isMarked: Bool
    let action: () -> Void

    private var style: Style {
        switch (isOpen, isMarked) {
        case (true, true): Style(fill: Theme.accent, edge: Theme.accent, ink: Theme.onAccent)
        case (true, false): Style(fill: Theme.bg, edge: Theme.accent, ink: Theme.accentText)
        case (false, true): Style(fill: Theme.accentSoft, edge: .clear, ink: Theme.onAccentSoft)
        case (false, false): Style(fill: .clear, edge: Theme.border, ink: Theme.text2)
        }
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 18, style: .circular)
        Button(action: action) {
            HStack(spacing: 6) {
                if takesSeveral { box }
                Text(label)
                    .typeset(.buttonSm)
                    .multilineTextAlignment(.leading)
            }
            .foregroundStyle(style.ink)
            .padding(.horizontal, 14)
            .padding(.vertical, 6)
            .frame(minHeight: 36)
            .background(style.fill, in: shape)
            .overlay(shape.strokeBorder(style.edge, lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .disabled(!isOpen)
        .accessibilityAddTraits(takesSeveral && isMarked ? .isSelected : [])
        .accessibilityIdentifier("wink.talk-option")
    }

    private var box: some View {
        RoundedRectangle(cornerRadius: 5, style: .continuous)
            .strokeBorder(style.ink, lineWidth: 1.5)
            .frame(width: 16, height: 16)
            .overlay { if isMarked { Icon(name: "check", size: 12, color: style.ink, stroke: 3) } }
    }
}
#endif
