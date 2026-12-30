#if os(iOS)
import SwiftUI

/// The mark, or the open bar with «Close» where the mark was.
///
/// Both can be dragged, and settle against the nearest side of the screen.
struct BarLayer: View {
    /// How the bar and the panels open and close: quickly, and without a bounce.
    static let animation = Animation.easeOut(duration: 0.18)
    /// How the overlay gets out of the way of the keyboard.
    static let keyboardAnimation = Animation.easeOut(duration: 0.25)

    @ObservedObject var model: OverlayModel
    @ObservedObject var state: OverlayState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // A point that the mark and «Close» are both centred on, so that neither moves while one turns into the other.
        Color.clear
            .frame(width: 0, height: 0)
            .overlay {
                if model.isBarShown { openBar } else { mark }
            }
            .animation(Self.animation, value: model.isOpen)
            .ghostWhileDragged(model)
            .opacity(model.isBarUnderKeyboard ? 0 : 1)
            .allowsHitTesting(!model.isBarUnderKeyboard)
            .onChange(of: model.isBarUnderKeyboard, initial: true) { _, isAway in HitAreas.isBarAway = isAway }
            .position(model.shownMark)
            .animation(Self.keyboardAnimation, value: model.keyboardTop)
            .opacity(state.isHidingTools || state.isStroking ? 0 : 1)
            .animation(.easeOut(duration: 0.12), value: state.isStroking)
    }

    /// The gesture is on the whole bar, which is still the same view when it turns round: the finger never loses it.
    private var openBar: some View {
        let isFlat = model.isBarFlat
        let length = isFlat ? model.flatBarWidth : model.shownBarHeight
        return OpenBar(model: model, state: state, isFlat: isFlat)
            .dragsOverlay(model)
            .fixedSize()
            .onGeometryChange(for: CGRect.self) {
                $0.frame(in: .global)
            } action: { frame in
                if model.isBarShown { HitAreas.bar = frame }
            }
            // As far beyond «Close» as the bar goes on its other side.
            .padding(edgeBeyondClose, length - 2 * BarMetrics.markInset)
            .transition(growth(from: 0.9))
    }

    private var edgeBeyondClose: Edge.Set {
        guard !model.isBarFlat else { return model.isOnRight ? .trailing : .leading }
        return model.growsUp ? .bottom : .top
    }

    private var mark: some View {
        CompactMark(model: model, state: state)
            .dragsOverlay(model)
            .fixedSize()
            .onGeometryChange(for: CGRect.self) {
                $0.frame(in: .global)
            } action: { frame in
                if !model.isBarShown { HitAreas.bar = frame }
            }
            .transition(growth(from: BarMetrics.closeSide / BarMetrics.markSide))
    }

    private func growth(from scale: CGFloat) -> AnyTransition {
        reduceMotion ? .opacity : .scale(scale: scale).combined(with: .opacity)
    }
}
#endif
