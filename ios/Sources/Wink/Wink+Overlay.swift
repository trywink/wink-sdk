#if os(iOS)
import Combine
import SwiftUI
import UIKit

// MARK: - Putting it on

extension Wink {
    /// The view that the overlay is in, once it is on.
    private static var overlay: PassThroughView?
    private static var overlayController: UIHostingController<WinkOverlay>?
    private static let toggle = OverlayToggle()

    /// The window of the app that the overlay is on.
    static var window: UIWindow? { overlay?.window }

    /// The safe area of the window.
    ///
    /// SwiftUI gives none to the overlay, whose view is not that of a view controller.
    static var windowInsets: UIEdgeInsets { window?.safeAreaInsets ?? .zero }

    /// Puts Wink over the app, or moves it to the active window when nobody can see its own any more.
    ///
    /// It can be called as many times as you want. It goes on as it was, with what was being written.
    public static func install() {
        guard Startup.enabled, #available(iOS 26, *) else { return }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let activeScene = scenes.first { $0.activationState == .foregroundActive }
        guard let overlay else {
            guard let scene = activeScene ?? scenes.first, let window = scene.shownWindow ?? scene.windows.first else { return }
            putOverlay(on: window)
            return
        }
        if isGone(overlay.window), let window = activeScene?.shownWindow { move(overlay, to: window) }
        #if targetEnvironment(macCatalyst)
        if let window = frontWindow(of: scenes), window !== overlay.window, isAtRest { move(overlay, to: window) }
        #endif
    }

    /// Makes the overlay, as the topmost view of a window of the app.
    ///
    /// It has no window of its own: ReplayKit records only that of the app, and the strokes have to be in the movies.
    @available(iOS 26, *)
    private static func putOverlay(on window: UIWindow) {
        _ = Fonts.registered

        let view = PassThroughView(frame: window.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.backgroundColor = .clear

        let controller = hosting(WinkOverlay(state: state))
        controller.overrideUserInterfaceStyle = Theme.style
        // With no safe area at all, or the keyboard would push the mark up. The overlay sees to both by itself.
        controller.safeAreaRegions = []
        controller.view.backgroundColor = .clear
        controller.view.frame = view.bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(controller.view)

        window.addSubview(view)
        overlay = view
        overlayController = controller
        view.isHidden = isHidden
        state.isHidden = isHidden
        toggle.attach(to: window)
        followScenes()
        #if targetEnvironment(macCatalyst)
        followKeyWindow(from: view)
        Keyboard.listen()
        #endif
        stayOnTop()
    }

    /// Returns a controller for a view that reads from left to right, as the languages of Wink do, in any app.
    static func hosting<Content: View>(_ view: Content) -> UIHostingController<Content> {
        let controller = UIHostingController(rootView: view)
        controller.traitOverrides.layoutDirection = .leftToRight
        return controller
    }
}

// MARK: - Staying on

extension Wink {
    private static let secondsBetweenChecks: TimeInterval = 0.3
    private static var topTimer: Timer?
    static let sceneCheck = PassthroughSubject<Void, Never>()

    /// Moves the overlay when its window goes.
    ///
    /// iOS activates the next window before it puts this one away, so that the next one is active is not enough.
    private static func followScenes() {
        for event in [UIScene.didEnterBackgroundNotification, UIScene.didDisconnectNotification] {
            NotificationCenter.default.addObserver(forName: event, object: nil, queue: .main) { _ in
                Task { @MainActor in install() }
            }
        }
    }

    /// Keeps the overlay over whatever the app presents, while it is not hidden.
    private static func stayOnTop() {
        topTimer?.invalidate()
        guard !isHidden else {
            topTimer = nil
            return
        }
        topTimer = Timer.scheduledTimer(withTimeInterval: secondsBetweenChecks, repeats: true) { _ in
            Task { @MainActor in
                #if targetEnvironment(macCatalyst)
                // A sheet of the app has a window of its own, and nothing tells when it comes or goes.
                install()
                #endif
                sceneCheck.send()
                guard let overlay, let window = overlay.superview, window.subviews.last !== overlay else { return }
                window.bringSubviewToFront(overlay)
            }
        }
    }

    /// Whether nobody can see a window any more.
    ///
    /// One that is inactive beside another one is still seen.
    static func isGone(_ window: UIWindow?) -> Bool {
        guard let window, !window.isHidden, let scene = window.windowScene else { return true }
        return scene.activationState == .background || scene.activationState == .unattached
    }

    static func move(_ overlay: UIView, to window: UIWindow) {
        overlay.frame = window.bounds
        window.addSubview(overlay)
        // They were presented over the window that went.
        isPresentingConnections = false
        overlay.isHidden = isHidden
        toggle.attach(to: window)
    }
}

extension UIWindowScene {
    /// The window of the app that is on the screen.
    var shownWindow: UIWindow? { windows.first { $0.windowLevel == .normal && !$0.isHidden } }
}

// MARK: - Hiding it

extension Wink {
    private static let hiddenKey = "winkCloudBeta.hidden"

    /// Whether the user hid the overlay.
    ///
    /// It is remembered from a launch to the next.
    static var isHidden: Bool { UserDefaults.standard.bool(forKey: hiddenKey) }

    /// Hides the overlay, or shows it again.
    ///
    /// The overlay ends what was going on.
    static func setHidden(_ isHidden: Bool) {
        UserDefaults.standard.set(isHidden, forKey: hiddenKey)
        state.isHidden = isHidden
        if isHidden { endEditing() }

        guard let overlay else { return }
        overlay.isHidden = isHidden
        stayOnTop()
        // Nobody asked for news meanwhile.
        if !isHidden { state.refresh() }
    }
}

// MARK: - The keyboard

extension Wink {
    /// Takes the keyboard away from the fields of the overlay.
    ///
    /// Those of the app keep it.
    static func endEditing() {
        overlay?.endEditing(true)
    }

    static func isInOverlay(_ view: UIView) -> Bool {
        overlay.map(view.isDescendant) ?? false
    }

    /// Whether the system shows a question of the overlay, which has keys of its own.
    static var isAsking: Bool { overlayController?.presentedViewController != nil }

    /// Finds the top of the keyboard.
    ///
    /// - Parameter frame: Where the keyboard is on the screen.
    /// - Returns: Its top, in points of the overlay, or nil while it is down.
    static func keyboardTop(_ frame: CGRect?) -> CGFloat? {
        guard let frame, let overlay, let screen = window?.windowScene?.screen else { return nil }
        let keyboard = overlay.convert(frame, from: screen.coordinateSpace)
        let isUp = keyboard.height > 0 && keyboard.minY < overlay.bounds.maxY - 1
        return isUp ? keyboard.minY : nil
    }
}

// MARK: - The connections

extension Wink {
    static var isPresentingConnections = false

    private static weak var connections: UIViewController?

    /// Presents the connections over what the app shows, and hides the overlay meanwhile.
    ///
    /// - Parameter haptic: Whether to answer with a tap of the device, as after a long press.
    @available(iOS 26, *)
    static func showConnections(haptic: Bool = false) {
        guard !isPresentingConnections, Startup.enabled, let overlay, !overlay.isHidden, let window,
            let presenter = presenter(in: window)
        else { return }
        if haptic { UIImpactFeedbackGenerator(style: .medium, view: window).impactOccurred() }

        let sheet = WinkConnectionSheet(cloud: cloudAddress) { [weak overlay] in
            isPresentingConnections = false
            overlay?.isHidden = isHidden
        }
        let controller = hosting(sheet)
        controller.modalPresentationStyle = .pageSheet
        controller.view.backgroundColor = .systemGroupedBackground
        sheet.size.attach(to: controller.sheetPresentationController)

        overlay.isHidden = true
        isPresentingConnections = true
        connections = controller
        presenter.present(controller, animated: true)
    }

    /// Closes the connections, unless they ask something.
    ///
    /// - Returns: Whether they close.
    static func closeConnections() -> Bool {
        guard let connections, connections.presentedViewController == nil else { return false }
        connections.dismiss(animated: true)
        return true
    }

    /// Returns what can present something over a window now, or nil while an alert or a change is on the screen.
    private static func presenter(in window: UIWindow) -> UIViewController? {
        #if targetEnvironment(macCatalyst)
        let root = rootWindow(of: window).rootViewController
        #else
        let root = window.rootViewController
        #endif
        guard var presenter = root else { return nil }
        while let next = presenter.presentedViewController { presenter = next }

        let isChanging = presenter.isBeingDismissed || presenter.isBeingPresented
        let isOnWindow = presenter.viewIfLoaded?.window === window
        return isChanging || !isOnWindow || presenter is UIAlertController ? nil : presenter
    }
}
#endif
