#if os(iOS)
import SwiftUI
import Testing
import UIKit
import WinkProtocol
@testable import Wink

/// A message that failed says so once in its conversation.
///
/// Reads what the real conversation draws. Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct FailedReplyTests {
    @Test(
        arguments: [
            (QueueItem.Stage.failed("The disk is full"), nil, "The disk is full"),
            (.failed(""), nil, "Could not be completed"),
            (.failed("Expired. Delivery unconfirmed."), DeliveryNotice.expired, "Expired. Delivery unconfirmed."),
            (.discarded, nil, "Could not be completed"),
        ] as [(QueueItem.Stage, DeliveryNotice?, String)]
    )
    func aFailedMessageSaysItOnce(stage: QueueItem.Stage, notice: DeliveryNotice?, reason: String) async throws {
        let state = OverlayState()
        let model = OverlayModel(state: state)
        let task = Instruction(text: "A task")
        let reply = Instruction(text: "A message", thread: task.id)
        let item = QueueItem(instruction: task, stage: .working(""), finishedAt: nil)
        state.items = [item]
        state.messages = [task.id: [QueueItem(instruction: reply, stage: stage, finishedAt: Date(), notice: notice)]]
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        model.stage = window.bounds.size
        window.rootViewController = UIHostingController(
            rootView: ConversationCard(model: model, voice: model.voice, state: state, item: item)
        )
        window.makeKeyAndVisible()
        window.layoutIfNeeded()

        var lines: [String] = []
        for _ in 0..<100 where !lines.contains(where: { $0.contains("A message") }) {
            try await Task.sleep(for: .milliseconds(100))
            lines = try window.readLines()
        }
        #expect(lines.filter { $0.contains("Could not be completed") }.count == 1, "\(lines)")
        #expect(lines.filter { $0.contains(reason) }.count == 1, "\(lines)")
    }
}
#endif
