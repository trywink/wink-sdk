#if os(iOS)
import SwiftUI
import Testing
import UIKit
@testable import Wink

/// Wink in another window.
///
/// The tests have no scene, so they do not cover `install` itself.
@Suite(.serialized, .sharesWink) @MainActor struct WindowTests {
    @Test func theCardGoesToTheOtherWindowAsItWas() async throws {
        Draft(text: "Half written").save()
        defer { Draft.clear() }
        let overlay = PassThroughView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        let controller = UIHostingController(rootView: WinkOverlay(state: Wink.state))
        controller.view.frame = overlay.bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.addSubview(controller.view)
        let first = UIWindow(frame: overlay.frame)
        let second = UIWindow(frame: CGRect(x: 0, y: 0, width: 700, height: 500))
        first.makeKeyAndVisible()
        first.addSubview(overlay)
        try await eventually { field(in: first)?.text == "Half written" }
        field(in: first)?.insertText(" and more")
        try await Task.sleep(for: .milliseconds(100))
        // What is on the screen travels, not what the disk says.
        Draft.clear()

        second.makeKeyAndVisible()
        Wink.move(overlay, to: second)
        try await Task.sleep(for: .milliseconds(100))
        #expect(field(in: first) == nil)
        #expect(field(in: second)?.text == "Half written and more")
        #expect(overlay.frame == second.bounds)
    }

    @Test func aWindowIsGoneWhenNobodySeesIt() {
        #expect(Wink.isGone(nil))
        #expect(Wink.isGone(UIWindow()), "with no scene")
    }

    @Test func theMarkStaysInsideASmallerWindow() {
        let model = OverlayModel(state: OverlayState())
        model.stage = CGSize(width: 1000, height: 1300)
        model.drag(by: CGSize(width: -20, height: 200))
        model.endDrag()
        #expect(model.markPosition.x > 900 && model.markPosition.y > 1200)
        model.stage = CGSize(width: 500, height: 700)
        #expect(model.markPosition == CGPoint(x: 452, y: 652))
    }

    private func field(in view: UIView) -> UITextView? {
        if let text = view as? UITextView, text.isEditable { return text }
        return view.subviews.lazy.compactMap(field).first
    }
}
#endif
