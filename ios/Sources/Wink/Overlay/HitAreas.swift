#if os(iOS)
import CoreGraphics
import Foundation

/// Which touches are for the overlay.
///
/// The others go on to the app.
///
/// SwiftUI draws its buttons inside one view, so UIKit cannot tell a tap on a button from one on the empty background. The overlay
/// says here where its controls are, in points of the window.
@MainActor
enum HitAreas {
    // MARK: Every touch

    static var isDrawing = false
    /// The user is choosing what to capture or to record.
    static var isChoosingZone = false
    /// A panel has the whole screen, and a tap outside closes it.
    static var isModal = false

    // MARK: Only on the controls

    /// The mark, or the open bar.
    ///
    /// Its labels are only words: a touch there goes to the app.
    static var bar: CGRect = .zero
    /// The open bar does not fit over the keyboard, and its place is the app's.
    static var isBarAway = false
    /// The open panel.
    ///
    /// Without one it has to be nil, or it would keep touches of the app.
    static var panel: CGRect?
    /// The time of the recording, in each place where it shows.
    static var pills: [UUID: CGRect] = [:]

    /// What is called after each touch that went to the app.
    static var onAppTouch: (() -> Void)?
}

// MARK: - Telling them apart

extension HitAreas {
    /// How far out of the bar a touch is still for it.
    private static let barReach: CGFloat = 6
    /// The time of the recording is 30 high, and is touched as if it were 44.
    private static let pillReach: CGFloat = 7

    /// Whether a touch at a point of the window is for the overlay.
    static func takes(_ point: CGPoint) -> Bool {
        isDrawing || isChoosingZone || isModal || contains(point)
    }

    /// Whether a point of the window is on one of the controls.
    static func contains(_ point: CGPoint) -> Bool {
        let isOnBar = !isBarAway && bar.insetBy(dx: -barReach, dy: -barReach).contains(point)
        let isOnPanel = panel?.contains(point) ?? false
        return isOnBar || isOnPanel || pills.values.contains { $0.insetBy(dx: 0, dy: -pillReach).contains(point) }
    }

    /// Whether a panel is open, or something is being drawn, chosen or recorded.
    static var isInUse: Bool { isDrawing || isChoosingZone || isModal || panel != nil || !pills.isEmpty }

    static func appTouched() {
        guard let onAppTouch else { return }
        // Once the touch has gone on.
        Task { @MainActor in onAppTouch() }
    }
}
#endif
