#if targetEnvironment(macCatalyst)
import UIKit

/// Going to the window that the user is on, of all those that an app can have on a Mac.
extension Wink {
    /// Whether what the user types goes to the window of the overlay.
    static var isInKeyWindow: Bool { window.map(isKey) ?? false }

    /// Nothing is being done, so the mark can go to another window.
    static var isAtRest: Bool { !HitAreas.isInUse && !state.hasStrokes && !state.isHidingTools && !isPresentingConnections }

    /// Moves the overlay to the window that the user goes to.
    static func followKeyWindow(from overlay: UIView) {
        overlay.registerForTraitChanges([UITraitActiveAppearance.self]) { (_: UIView, _: UITraitCollection) in
            // The next window becomes active after this one stops being so.
            Task { @MainActor in install() }
        }
    }

    /// Returns the window that the user is on, or the sheet over it, or nil while the user is on another app.
    static func frontWindow(of scenes: [UIWindowScene]) -> UIWindow? {
        for window in scenes.compactMap(\.shownWindow) {
            let front = sheet(over: window) ?? window
            if isKey(front) || isKey(window) { return front }
        }
        return nil
    }

    /// Returns the window of the app that a sheet is over, or the same window when it is not that of a sheet.
    static func rootWindow(of window: UIWindow) -> UIWindow {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.compactMap(\.shownWindow).first { sheet(over: $0) === window } ?? window
    }

    /// Whether a window is the one that the user is on.
    ///
    /// All those that can be seen are active, and each one is the key window of its own scene.
    private static func isKey(_ window: UIWindow) -> Bool {
        window.traitCollection.activeAppearance == .active
    }

    /// Returns the window of the topmost sheet, which takes all the clicks while it is there.
    private static func sheet(over window: UIWindow) -> UIWindow? {
        var controller = window.rootViewController
        var sheet: UIWindow?
        while let next = controller?.presentedViewController {
            let isSheet = next.presentationController is UISheetPresentationController
            if isSheet, !next.isBeingDismissed, let own = next.viewIfLoaded?.window, own !== window { sheet = own }
            controller = next
        }
        return sheet
    }
}
#endif
