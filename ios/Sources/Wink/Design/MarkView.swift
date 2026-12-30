#if os(iOS)
import SwiftUI

/// The mark of Wink: a bubble with a square corner, the W, and the pink dot that winks.
struct MarkView: View {
    /// The side of the square that the mark is drawn in.
    let side: CGFloat
    /// The bubble turns round on the left half of the screen, and the W and the dot do not.
    let isMirrored: Bool

    var body: some View {
        let mark = WinkIcons.Mark.self
        let scale = side / mark.box
        let isSmall = side < mark.smallBelow
        let lineWidth = (isSmall ? mark.wStrokeSmall : mark.wStroke) * scale
        let radius = (isSmall ? mark.dot.rSmall : mark.dot.r) * scale
        ZStack(alignment: .topLeading) {
            MarkBubble(fill: Theme.markBody, isMirrored: isMirrored)
            VectorShape(commands: mark.w, box: mark.box)
                .stroke(Theme.markGlyph, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round))
            Circle()
                .fill(Theme.accent)
                .frame(width: radius * 2, height: radius * 2)
                .offset(x: mark.dot.x * scale - radius, y: mark.dot.y * scale - radius)
        }
        .frame(width: side, height: side)
        .accessibilityHidden(true)
    }
}

/// «Close» in the place of the mark: its bubble in pink, with an ✕.
struct CloseMark: View {
    let side: CGFloat
    let isMirrored: Bool

    var body: some View {
        let mark = WinkIcons.Mark.self
        ZStack {
            MarkBubble(fill: Theme.accent, isMirrored: isMirrored)
            VectorShape(commands: mark.x, box: mark.box)
                .stroke(Theme.onAccent, style: StrokeStyle(lineWidth: mark.xStroke * side / mark.box, lineCap: .round))
        }
        .frame(width: side, height: side)
        .accessibilityHidden(true)
    }
}

/// The bubble of the mark, which fades from one side to the other as it turns round.
private struct MarkBubble: View {
    let fill: Color
    let isMirrored: Bool

    var body: some View {
        let bubble = VectorShape(commands: WinkIcons.Mark.square, box: WinkIcons.Mark.box)
        ZStack {
            bubble.fill(fill).opacity(isMirrored ? 0 : 1)
            // Added to the other one, so that where they overlap it never gets thinner.
            bubble.fill(fill).scaleEffect(x: -1, y: 1).opacity(isMirrored ? 1 : 0).blendMode(.plusLighter)
        }
        .compositingGroup()
        .animation(.easeOut(duration: 0.18), value: isMirrored)
    }
}
#endif
