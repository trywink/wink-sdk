#if os(iOS)
import SwiftUI

extension View {
    /// Lets the overlay be dragged by this view.
    func dragsOverlay(_ model: OverlayModel) -> some View {
        simultaneousGesture(
            // Less than this is a tap.
            DragGesture(minimumDistance: 6, coordinateSpace: .named(WinkOverlay.coordinateSpace))
                .onChanged { model.drag(by: $0.translation) }
                .onEnded { _ in model.endDrag() }
        )
    }

    /// Makes it almost transparent while the overlay is dragged, so that the app is seen through it.
    func ghostWhileDragged(_ model: OverlayModel) -> some View {
        modifier(Ghost(isDragging: model.isDragging))
    }

    /// Shows it only while the overlay is still, and has no panel open.
    func shownAtRest(_ model: OverlayModel) -> some View {
        let isAway = model.isDragging || model.panel != nil
        return opacity(isAway ? 0 : 1).animation(.easeOut(duration: 0.12), value: isAway)
    }
}

private struct Ghost: ViewModifier {
    let isDragging: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.animation(reduceMotion ? nil : .easeOut(duration: 0.1)) {
            // As one picture, or what is under each layer would show through it.
            $0.compositingGroup().opacity(isDragging ? 0.3 : 1)
        }
    }
}
#endif
