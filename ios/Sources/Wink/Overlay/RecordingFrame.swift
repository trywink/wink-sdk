#if os(iOS)
import SwiftUI

/// The line round the area that is being recorded.
///
/// It is a little away from it: the movie is cut to whole pixels, and none of them can be of the line.
struct RecordingFrame: View {
    private static let gap: CGFloat = 3
    private static let lineWidth: CGFloat = 2

    let zone: CGRect

    var body: some View {
        let outset = 2 * (Self.gap + Self.lineWidth)
        Rectangle()
            .strokeBorder(Theme.accent.opacity(0.9), lineWidth: Self.lineWidth)
            .frame(width: zone.width + outset, height: zone.height + outset)
            .position(x: zone.midX, y: zone.midY)
            .ignoresSafeArea()
            .allowsHitTesting(false)
    }
}
#endif
