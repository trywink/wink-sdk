#if os(iOS)
import SwiftUI

/// What hangs beside a button of the bar.
enum BarButtonLabel: Equatable {
    case words(String)
    /// The time of the recording.
    case time
}

/// A button of the bar, with its label towards the middle of the screen.
struct BarButton<Face: View>: View {
    @ObservedObject var model: OverlayModel
    /// Its name in `ui/options.json`.
    let option: String
    /// What VoiceOver reads.
    let name: String
    let label: BarButtonLabel?
    let count: Int
    let side: CGFloat
    /// The bar lies down.
    let isFlat: Bool
    let face: Face
    let action: () -> Void

    var body: some View {
        Button {
            // The finger that lifts after a drag has not tapped.
            if !model.tapEndsDrag { action() }
        } label: {
            face
                .frame(width: size.width, height: size.height)
                .badge(.count(count), diameter: 18, inset: 11, edge: model.isOnRight ? .trailing : .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name)
        .accessibilityIdentifier("wink.\(option)")
        // As wide as the bar, for the label to be beyond it.
        .frame(width: isFlat ? nil : BarMetrics.width, height: isFlat ? BarMetrics.width : nil)
        .overlay(alignment: labelAlignment) { hangingLabel }
    }

    /// «Close» never changes.
    ///
    /// The others have less room in a narrow window or in a low one.
    private var size: CGSize {
        guard side == BarMetrics.buttonSide else { return CGSize(width: side, height: side) }
        guard !isFlat else { return CGSize(width: model.flatButtonWidth, height: side) }
        return CGSize(width: side, height: model.isBarCompact ? BarMetrics.compactButtonHeight : side)
    }
}

// MARK: - Its label

extension BarButton {
    private var labelAlignment: Alignment {
        guard !isFlat else { return model.growsUp ? .top : .bottom }
        return model.isOnRight ? .leading : .trailing
    }

    private var hangingLabel: some View {
        let isOnRight = model.isOnRight
        let growsUp = model.growsUp
        let gap = BarMetrics.labelGap
        return
            labelContent
            .fixedSize()
            .alignmentGuide(isOnRight ? .leading : .trailing) { isOnRight ? $0[.trailing] + gap : $0[.leading] - gap }
            // This one is for a bar that lies down: the time goes over it, or under it.
            .alignmentGuide(growsUp ? .top : .bottom) { growsUp ? $0[.bottom] + gap : $0[.top] - gap }
            // Other words take their place at once: the old ones do not fade.
            .animation(nil, value: label)
            .shownAtRest(model)
    }

    @ViewBuilder private var labelContent: some View {
        switch label {
        case .words(let words): Tooltip(text: words).accessibilityHidden(true)
        // An open panel shows it already.
        case .time: if model.panel == nil { RecordingPill(model: model) }
        case nil: EmptyView()
        }
    }
}

/// A few words on a dark ground, like the labels of the bar.
struct Tooltip: View {
    let text: String

    var body: some View {
        Text(text)
            .typeset(.tooltip)
            .foregroundStyle(Theme.tooltipFg)
            .padding(.horizontal, 10)
            .frame(minHeight: 30)
            .background(Theme.tooltipBg, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .allowsHitTesting(false)
    }
}
#endif
