#if os(iOS)
import SwiftUI

/// Where the mark is, and how its bar fits on the screen.
extension OverlayModel {
    /// The safe area of the window.
    ///
    /// The overlay goes from edge to edge.
    var insets: UIEdgeInsets { Wink.windowInsets }

    /// Where the mark is, or its first place: on the right, at four fifths of the height.
    var markPosition: CGPoint {
        position ?? snapped(CGPoint(x: stage.width, y: stage.height * 0.8))
    }

    /// Where the mark shows: in its place, or higher while the keyboard would cover it or its bar.
    ///
    /// The bar with a panel beside it stays in its place when it does not fit over the keyboard, and hides
    /// (``isBarUnderKeyboard``).
    var shownMark: CGPoint {
        let mark = barPosition
        guard let lift = keyboardLift, lift > 0 else { return mark }
        return CGPoint(x: mark.x, y: mark.y - lift)
    }

    /// The bar grows up from the mark in the lower half of the screen, and down in the upper half.
    var growsUp: Bool { markPosition.y > stage.height / 2 }

    /// The mark is on the right half of the screen, so what hangs from it goes to its left.
    var isOnRight: Bool { markPosition.x > stage.width / 2 }
}

// MARK: - The shape of the bar

extension OverlayModel {
    /// The bar shows, whole or small, in place of the mark alone.
    var isBarShown: Bool { isOpen || isBarMini }

    /// The folded drawing tools include writing, except while recording a movie.
    var showsDrawingBar: Bool { !isOpen && isDrawing && screenRecording.phase == .idle }

    var isBarMini: Bool { showsDrawingBar || (!isOpen && screenRecording.phase == .recording) }

    /// The buttons are closer together, for a bar that would not fit otherwise.
    var isBarCompact: Bool { barRoom < BarMetrics.height }

    /// The bar lies down beside the mark, as it does not even fit with its buttons together.
    var isBarFlat: Bool {
        if showsDrawingBar { return barRoom < BarMetrics.compactDrawingHeight }
        return isOpen && mustLieDown
    }

    private var mustLieDown: Bool { barRoom < BarMetrics.compactHeight }

    var openBarHeight: CGFloat {
        if mustLieDown { return BarMetrics.width }
        return isBarCompact ? BarMetrics.compactHeight : BarMetrics.height
    }

    var shownBarHeight: CGFloat {
        guard isBarMini else { return openBarHeight }
        if isBarFlat { return BarMetrics.width }
        if showsDrawingBar { return isBarCompact ? BarMetrics.compactDrawingHeight : BarMetrics.drawingHeight }
        return isBarCompact ? BarMetrics.compactMiniHeight : BarMetrics.miniHeight
    }

    /// The width of a button of the bar that lies down: less than usual in a narrow window.
    var flatButtonWidth: CGFloat {
        let mark = snapped(markPosition).x
        let isOnRight = mark > stage.width / 2
        let room = isOnRight ? mark - insets.left : stage.width - insets.right - mark
        if showsDrawingBar {
            let available = stage.width - insets.left - insets.right - 2 * BarMetrics.markMargin
            return min(BarMetrics.buttonSide, max(0, available - flatRest) / flatButtonCount)
        }
        let roomForButtons = room + BarMetrics.markInset - BarMetrics.margin - flatRest
        return min(BarMetrics.buttonSide, roomForButtons / flatButtonCount)
    }

    var flatBarWidth: CGFloat {
        flatRest + flatButtonCount * flatButtonWidth
    }

    private var flatRest: CGFloat { showsDrawingBar ? BarMetrics.flatDrawingRest : BarMetrics.flatRest }
    private var flatButtonCount: CGFloat { showsDrawingBar ? 3 : CGFloat(BarMetrics.buttonCount) }

    /// The height between the top and the bottom of the safe area, less the margins of the bar.
    var wholeBarRoom: CGFloat { stage.height - insets.top - insets.bottom - 2 * BarMetrics.margin }

    /// The height that the open bar can have: no button is ever off the screen, nor under the keyboard.
    ///
    /// A bar with a panel beside it does not change for the keyboard.
    private var barRoom: CGFloat {
        guard let keyboardTop, panel == nil else { return wholeBarRoom }
        return min(wholeBarRoom, keyboardTop - insets.top - 2 * BarMetrics.margin)
    }
}

// MARK: - The place of the bar

extension OverlayModel {
    /// The place of the mark, moved as little as its bar needs to be whole on the screen.
    private var barPosition: CGPoint {
        guard isBarShown else { return markPosition }
        var mark = markPosition
        let heightAbove = growsUp ? shownBarHeight - BarMetrics.markInset : BarMetrics.markInset
        let highest = insets.top + BarMetrics.margin + heightAbove
        let lowest = stage.height - insets.bottom - BarMetrics.margin - shownBarHeight + heightAbove
        mark.y = min(max(mark.y, highest), lowest)
        if isBarFlat { mark.x = flatBarPosition(mark.x) }
        return mark
    }

    /// Returns where the mark goes when its bar lies down: as far as the finger takes it while the bar is whole.
    ///
    /// Past the middle of the screen, the bar is at its other side.
    private func flatBarPosition(_ x: CGFloat) -> CGFloat {
        let first = insets.left + BarMetrics.margin
        let last = stage.width - insets.right - BarMetrics.margin
        let widthBeyond = flatBarWidth - BarMetrics.markInset
        return isOnRight
            ? min(max(x, first + widthBeyond), last - BarMetrics.markInset)
            : max(min(x, last - widthBeyond), first + BarMetrics.markInset)
    }

    /// The open bar does not fit between the top of the safe area and the keyboard.
    var isBarUnderKeyboard: Bool { keyboardLift == nil }

    /// How far up the overlay goes for the keyboard, or nil when the bar does not fit over it.
    private var keyboardLift: CGFloat? {
        guard let keyboardTop, !isDragging else { return 0 }
        let shown = shownRange
        let lift = max(0, shown.bottom + BarMetrics.margin - keyboardTop)
        let fits = lift == 0 || shown.top - lift >= insets.top + BarMetrics.margin
        return fits || !isBarShown ? lift : nil
    }

    /// The top and the bottom of the mark, or of its bar.
    private var shownRange: (top: CGFloat, bottom: CGFloat) {
        let mark = barPosition.y
        guard isBarShown else { return (mark - BarMetrics.markSide / 2, mark + BarMetrics.markSide / 2) }
        return growsUp
            ? (mark + BarMetrics.markInset - shownBarHeight, mark + BarMetrics.markInset)
            : (mark - BarMetrics.markInset, mark - BarMetrics.markInset + shownBarHeight)
    }
}

// MARK: - Moving it

extension OverlayModel {
    /// The finger that lifts now ends a drag, so it is not a tap.
    ///
    /// The bar can be dragged from any of its buttons.
    var tapEndsDrag: Bool { isDragging || hasJustDragged }

    /// Moves the mark as much as the finger, from where it shows: it never jumps.
    func drag(by translation: CGSize) {
        let start = dragStart ?? shownMark
        dragStart = start
        if !isDragging { isDragging = true }
        position = CGPoint(x: start.x + translation.width, y: start.y + translation.height)
    }

    /// Lets go of the mark, which settles against the nearest side.
    func endDrag() {
        dragStart = nil
        isDragging = false
        let released = markPosition
        withAnimation(.snappy(duration: 0.25)) { position = snapped(released) }

        hasJustDragged = true
        Task {
            try? await Task.sleep(for: .milliseconds(300))
            hasJustDragged = false
        }
    }

    /// Returns where the mark settles from a point: against the nearest side, and inside the safe area.
    func snapped(_ point: CGPoint) -> CGPoint {
        let inset = BarMetrics.markMargin + BarMetrics.markSide / 2
        let left = insets.left + inset
        let right = max(left, stage.width - insets.right - inset)
        let top = insets.top + inset
        let bottom = max(top, stage.height - insets.bottom - inset)
        let isOnLeft = point.x < stage.width / 2
        return CGPoint(x: isOnLeft ? left : right, y: min(max(point.y, top), bottom))
    }
}
#endif
