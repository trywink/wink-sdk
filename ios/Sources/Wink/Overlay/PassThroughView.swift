#if os(iOS)
import UIKit

/// The view that the overlay is in, over the app.
///
/// It lets through every touch that is not for the overlay.
final class PassThroughView: UIView {
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard HitAreas.takes(convert(point, to: nil)) else {
            if event?.type == .touches { HitAreas.appTouched() }
            return nil
        }
        return super.hitTest(point, with: event)
    }
}
#endif
