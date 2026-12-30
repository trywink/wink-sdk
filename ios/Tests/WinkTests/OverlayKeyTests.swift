#if os(iOS)
import Combine
import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// What the keys of a computer do.
///
/// Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct OverlayKeyTests {
    let state = OverlayState()
    let model: OverlayModel

    init() {
        Wink.cloudAddress = ""
        try? FileManager.default.removeItem(at: Wink.outbox)
        Draft.clear()
        model = OverlayModel(state: state)
        model.stage = CGSize(width: 1024, height: 768)
    }

    @Test func escapeClosesOneThingAtATime() throws {
        #expect(!model.press(.escape), "with nothing open it is for the app")

        let task = try #require(Wink.task("A task"))
        state.reload()
        model.isOpen = true
        model.openConversation(task)
        model.startCapture(inConversation: task)
        #expect(model.press(.escape) && !model.isCapturing && model.conversationID == task)
        #expect(model.press(.escape) && model.panel == nil && !model.isOpen, "as its ✕")
        #expect(!model.press(.escape))

        model.isOpen = true
        #expect(model.press(.escape) && !model.isOpen)
    }

    @Test func returnTakesTheWholeScreenOnlyWhileItIsAsked() {
        #expect(!model.press(.accept))
        model.startCapture()
        #expect(model.press(.accept) && !model.isCapturing)
    }

    @Test func theArrowsMoveInWhatIsWritten() throws {
        var steps: [Int] = []
        let listener = model.steps.sink { steps.append($0) }
        defer { listener.cancel() }
        #expect(!model.press(.next), "no conversation is open")

        let task = try #require(Wink.task("A task"))
        state.reload()
        model.openConversation(task)
        #expect(model.press(.next) && model.press(.previous))
        model.replyTexts[task] = "Reply"
        #expect(!model.press(.next))
        #expect(steps == [1, -1])
        model.replyTexts[task] = nil
        model.closePanel()
    }

    @Test func sendingNeedsACardOrAConversation() {
        #expect(!model.press(.send))
        model.panel = .card
        #expect(model.press(.send) && model.panel == .card, "with nothing written nothing is sent")
        model.closePanel()
    }

    @Test func overAPictureOnlyEscapeDoesSomething() throws {
        let task = try #require(Wink.task("A task"))
        state.reload()
        model.openConversation(task)
        model.replyTexts[task] = "Reply"
        model.viewedItem = state.items.first
        #expect(!model.press(.send) && model.replyTexts[task] == "Reply")
        model.replyTexts[task] = nil
        #expect(!model.press(.next))
        #expect(model.press(.escape) && model.viewedItem == nil && model.conversationID == task)
        model.closePanel()
    }

    @Test func hiddenItTakesNone() {
        model.isOpen = true
        state.isHidden = true
        #expect(!model.press(.escape) && model.isOpen)
    }
}
#endif
