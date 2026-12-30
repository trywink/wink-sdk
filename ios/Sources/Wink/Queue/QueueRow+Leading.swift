#if os(iOS)
import SwiftUI

/// What a row begins with: its thumbnail, or a circle that says how it ended.
extension QueueRow {
    private static let circleSide: CGFloat = 32

    /// The circle that ticks a follow-up is only there when its agent is done with it.
    @ViewBuilder var leading: some View {
        if question != nil {
            questionMark
        } else if let resolve {
            tick(resolve)
        } else if AttachmentViewer.file(of: item) != nil {
            attachment
        } else {
            switch item.stage {
            case .done where pending == nil:
                circle(Theme.selectedBg, icon: "check", Theme.selectedFg)
            case .failed where pending == nil, .discarded where pending == nil:
                circle(Theme.accentSoft, icon: "alert", Theme.onAccentSoft)
            case .toSend, .received, .working, .withdrawn, .done, .failed, .discarded:
                ItemThumbnail(item: item).onTapGesture { open() }
            }
        }
    }

    private var questionMark: some View {
        Circle()
            .fill(Theme.accent)
            .frame(width: Self.circleSide, height: Self.circleSide)
            .overlay(Text(verbatim: "?").typeset(.askMark).foregroundStyle(Theme.onAccent))
            .accessibilityHidden(true)
    }

    private func circle(_ color: Color, icon: String, _ iconColor: Color) -> some View {
        Circle()
            .fill(color)
            .frame(width: Self.circleSide, height: Self.circleSide)
            .overlay(Icon(name: icon, size: 18, color: iconColor, stroke: 2.5))
    }

    private func tick(_ resolve: @escaping () -> Void) -> some View {
        Button(action: resolve) {
            Circle()
                .strokeBorder(Theme.iconMuted, lineWidth: 2)
                .frame(width: Self.circleSide, height: Self.circleSide)
                .overlay(alignment: .bottomTrailing) { outcome.offset(x: 5, y: 5) }
                .touchArea(CGSize(width: Self.circleSide, height: Self.circleSide))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Mark as resolved"))
        .accessibilityValue(spokenOutcome)
        .accessibilityIdentifier("wink.resolve-follow-up")
    }

    private var attachment: some View {
        Button {
            model.viewedItem = item
        } label: {
            ItemThumbnail(item: item)
                .overlay(alignment: .bottomTrailing) { outcome.offset(x: 4, y: 4) }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("View") + " · " + item.kindLabel)
        .accessibilityIdentifier("wink.queue-attachment")
    }
}

// MARK: - How it ended

extension QueueRow {
    private var isOver: Bool { item.isFinished && pending == nil }

    private var spokenOutcome: String {
        guard isOver else { return "" }
        return item.isDone ? L("Handled") : L("Could not be completed")
    }

    /// A small badge on the corner of the circle or of the thumbnail.
    @ViewBuilder private var outcome: some View {
        if isOver {
            let isDone = item.isDone
            Circle()
                .fill(isDone ? Theme.success : Theme.accent)
                .frame(width: 16, height: 16)
                .overlay(Icon(name: isDone ? "check" : "alert", size: 10, color: isDone ? Theme.selectedFg : Theme.onAccent, stroke: 3))
                .background(Circle().fill(Theme.surface).frame(width: 20, height: 20))
                .accessibilityHidden(true)
        }
    }
}
#endif
