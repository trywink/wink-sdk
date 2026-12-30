#if os(iOS)
import SwiftUI

/// The title of the inbox, with how the connection is and what is left of the week.
struct QueueHeader: View {
    /// How much of it there is room for.
    private enum Fit { case whole, withoutIcon, compact }

    @ObservedObject var model: OverlayModel
    @ObservedObject var state: OverlayState
    var body: some View {
        ViewThatFits(in: .horizontal) {
            row(.whole)
            row(.withoutIcon)
            row(.compact)
        }
        .frame(height: 36)
    }

    private func row(_ fit: Fit) -> some View {
        let isCompact = fit == .compact
        return HStack(spacing: isCompact ? 4 : 8) {
            if fit == .whole { Icon(name: "queue", size: 24, color: Theme.accent) }
            Text(L("Inbox"))
                .typeset(titleStyle(fit))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
                .minimumScaleFactor(isCompact ? 0.75 : 1)
                .fixedSize(horizontal: !isCompact, vertical: false)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            QueueConnection(
                light: state.light,
                isCompact: isCompact,
                quota: Wink.weekLeft(heard: nil),
                lastCheck: state.inboxNotice
            )
            .fixedSize()
            CloseButton(identifier: "wink.close-queue") { model.panel = nil }
        }
        .frame(minWidth: fit == .whole ? 356 : nil)
    }

    private func titleStyle(_ fit: Fit) -> TextStyle {
        guard fit != .whole else { return .title }
        return TextStyle(font: "SpaceGrotesk-Bold", size: fit == .compact ? 15 : 17, lineHeight: 22, relativeTo: .title3)
    }
}
#endif
