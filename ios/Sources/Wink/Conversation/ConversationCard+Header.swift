#if os(iOS)
import SwiftUI

/// Back to the queue, the circle that ticks a follow-up, the title, and the arrows to the other tasks.
///
/// While a voice note is recorded only its ✕ can be touched, if there is one.
extension ConversationCard {
    var header: some View {
        let tasks = state.conversations
        let index = tasks.firstIndex { $0.id == item.id }
        return HStack(spacing: 8) {
            Group {
                RoundButton(identifier: "wink.back-reply", label: L("Back")) {
                    Icon(name: "chevron-left", size: 20)
                } action: {
                    model.backToQueue()
                }
                if canBeTicked || tickedID == item.id { tick }
                Text(L("Conversation"))
                    .typeset(.title)
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                Spacer(minLength: 4)
                if isCompact { hideKeyboardButton }
                if let index { arrows(at: index, of: tasks.count) }
            }
            .disabled(voice.isTakingNote)
            if index == nil {
                CloseButton(identifier: "wink.close-reply") { model.tapOutside() }
            }
        }
        .frame(minHeight: 36)
    }

    private var hideKeyboardButton: some View {
        Button {
            isWriting = false
        } label: {
            Image(systemName: "keyboard.chevron.compact.down").frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Hide keyboard"))
    }

    private func arrows(at index: Int, of count: Int) -> some View {
        let isFirst = index == 0
        let isLast = index >= count - 1
        return HStack(spacing: 4) {
            RoundButton(identifier: "wink.previous-reply", label: L("Previous task")) {
                Icon(name: "chevron-left", size: 20, color: isFirst ? Theme.iconMuted : Theme.text)
            } action: {
                go(-1)
            }
            .disabled(isFirst)
            Text(verbatim: "\(index + 1)/\(count)")
                .typeset(.caption)
                .monospacedDigit()
                .foregroundStyle(Theme.text2)
                .fixedSize()
                .accessibilityLabel(L("\(index + 1) of \(count)"))
                .accessibilityIdentifier("wink.reply-position")
            RoundButton(identifier: "wink.next-reply", label: L("Next task")) {
                Icon(name: "chevron-right", size: 20, color: isLast ? Theme.iconMuted : Theme.text)
            } action: {
                go(1)
            }
            .disabled(isLast)
        }
    }
}

// MARK: - The circle

extension ConversationCard {
    /// Whether it is a follow-up whose agent is done with it.
    private var canBeTicked: Bool {
        state.hasSettled(item) && state.followUps.contains { $0.id == item.id }
    }

    private var tick: some View {
        let isTicked = tickedID == item.id
        return Button {
            resolve()
        } label: {
            ZStack {
                if isTicked {
                    Circle().fill(Theme.selectedBg)
                    Icon(name: "check", size: 18, color: Theme.selectedFg, stroke: 2.5)
                } else {
                    Circle().strokeBorder(Theme.iconMuted, lineWidth: 2)
                }
            }
            .frame(width: 32, height: 32)
            .touchArea(CGSize(width: 32, height: 32))
        }
        .buttonStyle(.plain)
        .disabled(isTicked)
        .accessibilityLabel(L("Mark as resolved"))
        .accessibilityIdentifier("wink.resolve-follow-up")
    }
}
#endif
