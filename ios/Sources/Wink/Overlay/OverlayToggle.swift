#if os(iOS)
import UIKit

/// Hides and shows the overlay when three fingers tap three times, anywhere on the key window.
///
/// It neither cancels nor delays anything, and recognizes its taps along with every other gesture: the app has all its touches.
@MainActor
final class OverlayToggle: NSObject {
    private lazy var tap: UITapGestureRecognizer = {
        let tap = UITapGestureRecognizer(target: self, action: #selector(toggle))
        tap.numberOfTouchesRequired = 3
        tap.numberOfTapsRequired = 3
        tap.cancelsTouchesInView = false
        tap.delaysTouchesBegan = false
        tap.delaysTouchesEnded = false
        tap.delegate = self
        return tap
    }()
    private var keyWindowObserver: NSObjectProtocol?

    /// Listens on a window, and on whichever becomes the key one after it.
    func attach(to window: UIWindow) {
        if tap.view !== window {
            tap.view?.removeGestureRecognizer(tap)
            window.addGestureRecognizer(tap)
        }
        if keyWindowObserver == nil { followKeyWindow() }
    }

    private func followKeyWindow() {
        let event = UIWindow.didBecomeKeyNotification
        keyWindowObserver = NotificationCenter.default.addObserver(forName: event, object: nil, queue: .main) { [weak self] notification in
            let window = notification.object as? UIWindow
            MainActor.assumeIsolated {
                guard let window, window.windowLevel == .normal else { return }
                self?.attach(to: window)
                // An app can make its window again: the overlay moves once the last one is out.
                Task { @MainActor in Wink.install() }
            }
        }
    }

    @objc private func toggle() {
        Wink.setHidden(!Wink.isHidden)
    }
}

extension OverlayToggle: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        true
    }
}
#endif
