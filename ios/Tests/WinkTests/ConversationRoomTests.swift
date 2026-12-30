#if os(iOS)
import SwiftUI
import Testing
import UIKit
import WinkProtocol

@testable import Wink

/// A conversation takes the room that the Inbox takes: all that there is for a panel, and no more than its words need.
@Suite(.serialized, .sharesWink) @MainActor struct ConversationRoomTests {
    private let state = OverlayState()
    private let model: OverlayModel
    private let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 440, height: 956))

    /// Where the panel is.
    private var shown: CGRect { HitAreas.panel ?? .zero }

    init() {
        Wink.cloudAddress = "" // nothing to pair with: what is sent waits in the queue
        try? FileManager.default.removeItem(at: Wink.outbox)
        model = OverlayModel(state: state)
        model.stage = window.bounds.size
    }

    @Test func aLongOneFillsTheScreenAsTheInboxDoes() async throws {
        try open(saying: String(repeating: "The agent explains what it saw and what it would do.\n", count: 60))
        let foot = model.stage.height - model.panelInsets.bottom
        #expect(await isAsTall(as: foot), "\(shown) to \(foot)")
        #expect(abs(shown.minY - model.panelInsets.top) < 1)
    }

    @Test func itStaysOverTheKeyboard() async throws {
        try open(saying: String(repeating: "The agent explains what it saw and what it would do.\n", count: 60))
        model.keyboardTop = 600
        let foot = model.stage.height - model.panelInsets.bottom
        #expect(foot < 600)
        #expect(await isAsTall(as: foot), "\(shown) to \(foot)")
    }

    @Test(arguments: [0, 100]) func theKeyboardHidesNoEndThatIsInSight(up: CGFloat) async throws {
        try open(saying: String(repeating: "The agent explains what it saw and what it would do.\n", count: 60))
        try await Task.sleep(for: .milliseconds(500))
        let thread = try #require(scrollView(in: window))
        thread.contentOffset.y -= up
        try await Task.sleep(for: .milliseconds(100))
        let place = thread.contentOffset.y
        model.keyboardTop = 600
        try await eventually { thread.bounds.height < 400 }
        try await Task.sleep(for: .milliseconds(500))
        let end = thread.contentSize.height - thread.bounds.height
        #expect(abs(thread.contentOffset.y - (up == 0 ? end : place)) < 1, "\(thread.contentOffset.y) of \(end)")
    }

    @Test func aShortOneIsAsTallAsItsWords() async throws {
        try open(saying: "Done.")
        try await eventually {
            guard let thread = scrollView(in: window) else { return false }
            return thread.contentSize.height > 0 && abs(thread.bounds.height - thread.contentSize.height) < 1
        }
        #expect(shown.height > 150 && shown.height < model.stage.height / 2, "\(shown)")
        #expect(window.bounds.contains(shown), "\(shown)")
        if UIDevice.current.userInterfaceIdiom == .phone {
            #expect(!model.opensBesideBar)
            #expect(shown.height > 150 && shown.maxY < model.stage.height / 2, "\(shown)")
            return
        }

        // The mark starts at the lower right. The short panel fits beside the bar, centred on the Inbox button.
        #expect(model.opensBesideBar && model.anchor == .queue)
        let edge = model.shownMark.x - BarMetrics.width / 2 - OverlayModel.PanelMetrics.gap
        let button = model.shownMark.y - BarMetrics.distanceToQueue
        #expect(abs(shown.minX - model.panelInsets.leading) < 1, "\(shown)")
        #expect(abs(shown.maxX - edge) < 1, "\(shown) to \(edge)")
        #expect(abs(shown.midY - button) < 1, "\(shown) by \(button)")
    }

    @Test func whatItSaysIsLargerThanWhatItIsDoing() {
        #expect(TextStyle.message.size - TextStyle.step.size >= 2)
    }

    /// Shows the conversation of a new task, in which the agent has said something.
    private func open(saying text: String) throws {
        let task = try #require(Wink.task("A task"))
        state.reload()
        state.entries[task] = [ThreadEntry(thread: task, by: "Agent", kind: .question, text: text, options: ["Yes", "No"])]
        HitAreas.panel = nil
        model.openConversation(task)
        window.rootViewController = UIHostingController(rootView: PanelLayer(model: model, state: state).ignoresSafeArea())
        window.makeKeyAndVisible()
    }

    /// The one of the whole conversation, not that of a text in it.
    private func scrollView(in view: UIView) -> UIScrollView? {
        if let scroll = view as? UIScrollView, !(scroll is UITextView) { return scroll }
        return view.subviews.lazy.compactMap(scrollView).first
    }

    private func isAsTall(as foot: CGFloat) async -> Bool {
        for _ in 0..<100 {
            if abs(shown.maxY - foot) < 1 { return true }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return false
    }
}
#endif
