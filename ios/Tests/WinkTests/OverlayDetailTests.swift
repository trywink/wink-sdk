#if os(iOS)
import SwiftUI
import Testing
import UIKit
import WinkProtocol
@testable import Wink

/// At rest, cut short and by voice.
///
/// Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct OverlayDetailTests {
    let state = OverlayState()
    let model: OverlayModel

    init() {
        try? FileManager.default.removeItem(at: Wink.outbox)
        Draft.clear()
        model = OverlayModel(state: state)
        model.stage = CGSize(width: 390, height: 844)
    }

    @Test func hiddenThereIsNoTimer() throws {
        state.startWatching()
        #expect(state.timer?.isValid == true)
        state.isHidden = true
        #expect(state.timer == nil)
        state.reload()
        #expect(state.timer == nil)
        state.isHidden = false
        #expect(state.timer?.isValid == true)
        state.isHidden = true

        // What can go and has not keeps its rounds: hidden or not, it is sent.
        defer { Wink.courier.take(.link(Link(reached: false))) }
        let id = try #require(Wink.task("Still to go"))
        state.reload()
        #expect(state.toSend.map(\.id) == [id] && state.timer == nil, "with no network, its return starts it")
        Wink.courier.take(.link(Link(reached: true)))
        state.reload()
        #expect(state.timer != nil)
        try FileManager.default.removeItem(at: Wink.outbox.appendingPathComponent(id))
        state.reload()
        #expect(state.timer == nil)
    }

    /// Written too long ago, a task goes under a new id: its conversation stays open, with what is written there.
    @Test func anOpenConversationStaysWithItsTaskUnderAnotherID() throws {
        let id = try #require(Wink.task("From the train"))
        let other = try #require(Wink.task("Another"))
        state.reload()
        model.replyTexts[other] = "For the other"
        model.openConversation(id)
        model.replyTexts[id] = "One more thing"
        let note = FileManager.default.temporaryDirectory.appendingPathComponent("voice-\(UUID().uuidString).m4a")
        try Data([1]).write(to: note)
        model.voice.attach(note)
        Wink.courier.record.add(id, to: .tooOld)
        Wink.courier.record.add(id, to: .failed)
        Wink.courier.resend(id)
        let new = Wink.courier.currentID(of: id)
        #expect(new != id)
        state.reload()
        #expect(model.conversationID == new && model.voice.readyNote == note)
        #expect(model.replyTexts == [new: "One more thing", other: "For the other"])
        model.panel = .queue
        model.openConversation(id)
        #expect(model.conversationID == new && model.voice.readyNote == note)
    }

    @Test func aRecordingCutShortSaysSo() {
        model.compose(nil)
        model.text = "Before"
        model.screenRecording = recording()
        #expect(model.isRecording)
        model.checkRecording()
        #expect(model.screenRecording.phase == .idle)
        #expect(model.recordingFailure == .cannotSave)
        #expect(model.text == "Before" && model.panel == .card)
    }

    @Test func escapeClosesEveryPanel() throws {
        let task = try #require(Wink.task("A task"))
        state.reload()
        model.panel = .queue
        model.escape()
        #expect(model.panel == nil)
        model.openConversation(task)
        model.replyTexts[task] = "Reply"
        model.escape()
        #expect(model.panel == nil && model.replyTexts[task] == "Reply")
        // A new card waits for Chat; a card for a thread, for its conversation.
        model.compose(nil)
        model.text = "Before"
        model.escape()
        #expect(model.panel == nil)
        model.toggleChat()
        #expect(model.panel == .card && model.text == "Before")
        model.closePanel()
        model.compose(nil, inConversation: task)
        model.text = "For the thread"
        model.escape()
        #expect(model.conversationID == task && model.replyTexts[task] == "For the thread")
        model.closePanel()
        model.edit(try #require(state.items.first { $0.id == task }))
        model.escape()
        #expect(model.panel == nil)
    }

    private func recording() -> ScreenRecording {
        var screen = ScreenRecording()
        screen.open(access: .denied)
        _ = screen.prepare(area: nil, access: .denied, isAvailable: true)
        _ = screen.didStart(.started(isMicrophoneOn: false), access: .denied)
        return screen
    }

    @Test func theBadgeIsReadInAnyLanguageOfTheApp() throws {
        func drawn(_ language: String) throws -> Data {
            let badge = ImageRenderer(content: Badge(sign: .count(12), diameter: 18).environment(\.locale, Locale(identifier: language)))
            return try #require(badge.uiImage?.pngData())
        }
        #expect(try drawn("ar_EG") == drawn("en_US"))
    }
}
#endif
