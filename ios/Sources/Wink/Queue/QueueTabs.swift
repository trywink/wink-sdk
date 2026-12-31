#if os(iOS)
import SwiftUI

/// What the inbox lists: everything, what is to send, or what is in progress, each with how many there are.
struct QueueTabs: View {
    /// How the tabs are drawn, from the widest to the narrowest.
    private enum Fit {
        case roomy, tight, small
        /// The number is under the words.
        case stacked

        var isSmall: Bool { self == .small || self == .stacked }
        var height: CGFloat { self == .stacked ? 40 : 36 }
        var cornerRadius: CGFloat { self == .stacked ? 14 : 18 }
    }

    @ObservedObject var state: OverlayState
    let draftCount: Int
    @Binding var tab: QueueSheet.Tab

    var body: some View {
        ViewThatFits(in: .horizontal) {
            tabs(.roomy)
            tabs(.tight)
            tabs(.small)
            tabs(.stacked)
        }
        .padding(4)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 22))
    }

    private func tabs(_ fit: Fit) -> some View {
        HStack(spacing: fit == .roomy ? 4 : 2) {
            button(.all, L("All · \(state.items.count + draftCount)"), "wink.tab-all", fit)
            button(.toSend, L("To send · \(state.toSend.count)"), "wink.tab-to-send", fit)
            button(.inProgress, L("In progress · \(inProgressCount)"), "wink.tab-working", fit)
        }
    }

    /// How many tasks are in progress, with those that are over and have a message that is not.
    private var inProgressCount: Int {
        let reopened = state.items.filter { $0.isFinished && state.pendingMessage(in: $0.id) != nil }
        return state.inProgress.count + reopened.count
    }

    private func button(_ value: QueueSheet.Tab, _ title: String, _ identifier: String, _ fit: Fit) -> some View {
        let isSelected = tab == value
        let isStacked = fit == .stacked
        return Button {
            withAnimation(.snappy(duration: 0.2)) { tab = value }
        } label: {
            Text(verbatim: isStacked ? title.replacingOccurrences(of: " · ", with: "\n") : title)
                .typeset(style(isSelected: isSelected, isSmall: fit.isSmall))
                .monospacedDigit()
                .multilineTextAlignment(.center)
                .lineLimit(isStacked ? 2 : 1)
                .minimumScaleFactor(isStacked ? 0.7 : 1)
                .fixedSize(horizontal: !isStacked, vertical: true)
                .foregroundStyle(isSelected ? Theme.selectedFg : Theme.text2)
                .padding(.horizontal, fit == .roomy ? 8 : 5)
                .frame(maxWidth: .infinity, minHeight: fit.height)
                .background(isSelected ? Theme.selectedBg : .clear, in: RoundedRectangle(cornerRadius: fit.cornerRadius))
                .contentShape(Rectangle())
                .touchArea(CGSize(width: 44, height: fit.height))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }

    private func style(isSelected: Bool, isSmall: Bool) -> TextStyle {
        let style = isSelected ? TextStyle.tab : .tabOff
        return isSmall ? TextStyle(font: style.font, size: 13, lineHeight: 16, relativeTo: .footnote) : style
    }
}
#endif
