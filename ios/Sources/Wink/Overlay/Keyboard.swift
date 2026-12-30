#if targetEnvironment(macCatalyst)
import UIKit

/// Hears the keys that are pressed in the window of the overlay, before the app does.
///
/// UIKit gives a key only to what has the focus, which can be in the app or nowhere. AppKit, which runs under it on a Mac, gives them all.
/// It is reached by name, since an app of Mac Catalyst cannot import it.
@MainActor
enum Keyboard {
    /// What is called with each key that the overlay knows, and returns whether it was for the overlay.
    static var onKey: ((OverlayKey) -> Bool)?

    private static var monitor: NSObject?

    /// Starts to listen.
    static func listen() {
        guard monitor == nil, let events = NSClassFromString("NSEvent"),
            let method = class_getClassMethod(events, NSSelectorFromString("addLocalMonitorForEventsMatchingMask:handler:"))
        else { return }
        typealias Handler = @convention(block) (NSObject) -> NSObject?
        typealias AddMonitor = @convention(c) (AnyClass, Selector, UInt64, @escaping Handler) -> NSObject?

        let addMonitor = unsafeBitCast(method_getImplementation(method), to: AddMonitor.self)
        let keyDown: UInt64 = 1 << 10
        monitor = addMonitor(events, method_getName(method), keyDown) { event in
            // AppKit calls it on the main thread.
            nonisolated(unsafe) let event = event
            let isTaken = MainActor.assumeIsolated { take(event) }
            return isTaken ? nil : event
        }
    }

    /// Returns whether a key was for the overlay.
    private static func take(_ event: NSObject) -> Bool {
        guard Wink.isInKeyWindow, let code = event.value(forKey: "keyCode") as? Int,
            let flags = event.value(forKey: "modifierFlags") as? Int
        else { return false }
        let modifiers = UIKeyModifierFlags(rawValue: flags).intersection([.command, .control, .alternate, .shift])

        if code == Code.w, modifiers == [.alternate, .shift] {
            let isRepeated = event.value(forKey: "isARepeat") as? Bool == true
            if !isRepeated { Wink.setHidden(!Wink.isHidden) }
            return true
        }
        guard let key = key(code, modifiers), !isForField(key) else { return false }
        return onKey?(key) ?? false
    }

    /// Whether a key is for the field that the user types in.
    ///
    /// It is while a character is being composed, as in Japanese, and in a field of the app. There only Escape is for the overlay, and the
    /// main button of its question while it asks for an area.
    private static func isForField(_ key: OverlayKey) -> Bool {
        guard let field = Wink.window.flatMap(focusedView) as? any UIView & UITextInput else { return false }
        let isComposing = field.markedTextRange != nil
        let isForAnyFocus = key == .escape || (key == .accept && HitAreas.isChoosingZone)
        return isComposing || (!isForAnyFocus && !Wink.isInOverlay(field))
    }

    private static func focusedView(in view: UIView) -> UIView? {
        view.isFirstResponder ? view : view.subviews.lazy.compactMap(focusedView).first
    }

    /// The numbers of the keys, which are those of their places on the keyboard.
    private enum Code {
        static let w = 13
        static let `return` = 36
        static let space = 49
        static let escape = 53
        static let left = 123
        static let right = 124
    }

    private static func key(_ code: Int, _ modifiers: UIKeyModifierFlags) -> OverlayKey? {
        switch code {
        case Code.return where modifiers == .command || modifiers == .control: .send
        case Code.return where modifiers.isEmpty, Code.space where modifiers.isEmpty: .accept
        case Code.escape: .escape
        case Code.left where modifiers.isEmpty: .previous
        case Code.right where modifiers.isEmpty: .next
        default: nil
        }
    }
}
#endif
