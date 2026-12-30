#if os(iOS)
import SwiftUI

/// An icon of the overlay, the same as on the web.
struct Icon: View {
    /// Its name in `ui/icons.json`.
    let name: String
    var size: CGFloat = 24
    var color: Color = Theme.text
    /// How wide the line is, in points and at any size.
    var stroke: CGFloat = 2

    var body: some View {
        let shape = VectorShape(commands: WinkIcons.paths[name] ?? "", box: WinkIcons.box)
        Group {
            if WinkIcons.filled.contains(name) {
                shape.fill(color)
            } else {
                shape.stroke(color, style: StrokeStyle(lineWidth: stroke, lineCap: .round, lineJoin: .round))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// The icon of the button that records the screen: a ring with a pink dot.
struct RecordIcon: View {
    var size: CGFloat = 24

    var body: some View {
        ZStack {
            Icon(name: "record", size: size)
            Icon(name: "dot", size: size, color: Theme.accent)
        }
    }
}
#endif
