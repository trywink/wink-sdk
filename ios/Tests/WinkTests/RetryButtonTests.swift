#if os(iOS)
import SwiftUI
import Testing
import UIKit
@testable import Wink

/// What a failed task offers follows the connection while it is on the screen.
///
/// Reads what the real inbox and the real conversation draw. Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct RetryButtonTests {
    @Test(arguments: [false, true])
    func retryComesAndGoesWithTheConnection(isInConversation: Bool) async throws {
        let namedAddress = Wink.cloudAddress
        defer { Wink.cloudAddress = namedAddress }
        // An app that uses no Wink Cloud can always send.
        Wink.cloudAddress = ""
        let id = try #require(Wink.task("A task that failed"))
        Wink.courier.record.add(id, to: .failed)
        let state = OverlayState()
        let model = OverlayModel(state: state)
        state.reload()
        let item = try #require(state.items.first { $0.id == id })

        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        defer { window.isHidden = true }
        model.stage = window.bounds.size
        let panel =
            isInConversation
            ? AnyView(ConversationCard(model: model, voice: model.voice, state: state, item: item))
            : AnyView(QueueSheet(model: model, state: state))
        window.rootViewController = UIHostingController(rootView: panel)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        #expect(try await offersRetry(true, in: window))

        // One that uses it, and has not been paired, cannot.
        Wink.cloudAddress = "https://cloud.example"
        state.reload()
        #expect(try await offersRetry(false, in: window))

        Wink.cloudAddress = ""
        state.reload()
        #expect(try await offersRetry(true, in: window))
    }

    /// Returns whether «Retry» shows, or goes, before long.
    private func offersRetry(_ isOffered: Bool, in window: UIWindow) async throws -> Bool {
        for _ in 0..<50 {
            if try window.readLines().contains(where: { $0.contains("Retry") }) == isOffered { return true }
            try await Task.sleep(for: .milliseconds(100))
        }
        return false
    }
}
#endif
