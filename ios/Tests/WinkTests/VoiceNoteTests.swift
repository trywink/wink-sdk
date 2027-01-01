#if os(iOS)
import AVFoundation
import SwiftUI
import Testing
import UIKit
import WinkProtocol
@testable import Wink

/// Stopping a voice note gives the editor back with the words, the capture and the note: the same walk as
/// web/packages/web/test/voice-note.mjs, on the real card, conversation and queue.
///
/// No microphone: the recorder is given its file. Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct VoiceNoteTests {
    let state = OverlayState()
    let model: OverlayModel
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))

    init() throws {
        Wink.cloudAddress = "" // nothing to pair with: what is sent waits in the queue
        try? FileManager.default.removeItem(at: Wink.outbox)
        Draft.clear()
        StoredDrawing.clear()
        Canvas.erase()
        model = OverlayModel(state: state)
        model.stage = window.bounds.size
    }

    /// The main thread cannot paint until three meter readings have already been taken.
    private final class MeterProbe: AVAudioRecorder, @unchecked Sendable {
        private let measured = DispatchSemaphore(value: 0)
        private var count = 0

        override func updateMeters() {}

        override func averagePower(forChannel channelNumber: Int) -> Float {
            count += 1
            if count == 3 { measured.signal() }
            return count == 2 ? -5 : -50
        }

        func waitForThreeReadings() -> Bool {
            measured.wait(timeout: .now() + 2) == .success
        }
    }

    @Test func aBlockedMainThreadDoesNotDropThePeak() async throws {
        let url = try VoiceNote.makeFile()
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1]
        let probe = try MeterProbe(url: url, settings: settings)
        let session = AVAudioSession.sharedInstance()
        model.voice.begin(NoteRecording(recorder: probe, previousSettings: NoteRecording.SessionSettings(of: session)))
        let sampled = probe.waitForThreeReadings()
        let received = await until { model.voice.levels.count >= 3 }
        let levels = Array(model.voice.levels.prefix(3))
        model.voice.cancel()
        try #require(await until { !model.voice.isBusy })
        #expect(sampled && received)
        #expect(levels == [0.05, 1, 0.05])
        #expect(model.voice.levels.isEmpty)
    }

    // MARK: A new instruction

    @Test func stoppingGivesTheEditorBackAndOneSendTakesEverything() async throws {
        let capture = try newCapture()
        model.compose(capture)
        show(card)
        try await type("Before")
        let note = try record()
        #expect(await until { field == nil }, "the note takes the field's place while it records")
        #expect(model.voice.stop {})
        #expect(await until { model.voice.readyNote != nil })
        #expect(await until { field?.isFirstResponder == true }, "the field is back, ready to type")
        #expect(field?.text == "Before" && model.attachment == capture && model.voice.readyNote == note)
        #expect(Wink.queue().isEmpty, "stopping sends nothing")
        // One note at a time, there to listen to.
        #expect(await model.voice.start() == false)
        #expect(FileManager.default.fileExists(atPath: note.path))
        try await type(" and after")
        #expect(model.text == "Before and after")
        model.submitCard()
        #expect(await until { Wink.queue().count == 1 && model.panel == nil })
        let sent = try #require(Wink.queue().first)
        #expect(sent.text == "Before and after" && sent.files == [capture.lastPathComponent, "voice.m4a"])
        #expect(model.voice.readyNote == nil && !FileManager.default.fileExists(atPath: note.path))
    }

    @Test func theLimitDoesTheSameAsStopping() async throws {
        model.compose(try newCapture())
        show(card)
        try await type("Before")
        let note = try record()
        #expect(model.voice.finishIfDue(at: .now + .seconds(61)))
        #expect(await until { model.voice.readyNote == note })
        #expect(await until { field?.isFirstResponder == true })
        #expect(field?.text == "Before" && model.attachment != nil && model.panel == .card && Wink.queue().isEmpty)
    }

    @Test func sendWhileRecordingSendsAtOnce() async throws {
        let capture = try newCapture()
        model.compose(capture)
        model.text = "Now"
        _ = try record()
        model.toggleVoiceNote()
        #expect(await until { Wink.queue().count == 1 && model.panel == nil })
        #expect(Wink.queue().first?.text == "Now" && Wink.queue().first?.files == [capture.lastPathComponent, "voice.m4a"])
    }

    @Test func aNoteAloneCanBeSent() async throws {
        model.compose(nil)
        try await stopped()
        #expect(model.hasSomethingToSend)
        model.submitCard()
        #expect(await until { Wink.queue().first?.files == ["voice.m4a"] })
    }

    @Test func discardErasesWordsCaptureStrokesAndNote() async throws {
        let capture = try newCapture()
        model.compose(capture)
        model.text = "Before"
        model.isDrawing = true
        let note = try await stopped()
        model.discardCard()
        #expect(model.panel == nil && model.text.isEmpty && model.attachment == nil && model.voice.readyNote == nil && !model.isDrawing)
        #expect(!FileManager.default.fileExists(atPath: note.path) && !FileManager.default.fileExists(atPath: capture.path))
        #expect(Draft.load() == nil && Wink.queue().isEmpty)
        model.toggleChat()
        #expect(model.text.isEmpty && model.attachment == nil && model.voice.readyNote == nil, "Chat opens empty")
    }

    // MARK: What closing keeps

    @Test func closingACardWithOnlyAVoiceNoteKeepsItForChat() async throws {
        model.compose(nil)
        let note = try await stopped()
        model.closeCard()
        model.toggleChat()
        #expect(model.voice.readyNote == note && FileManager.default.fileExists(atPath: note.path))
        model.discardCard()
    }

    @Test(arguments: [false, true]) func onlyTappingOutsideKeepsThePictureAndItsNote(outside: Bool) async throws {
        let capture = try newCapture()
        model.compose(capture)
        model.text = "Before"
        let note = try await stopped()
        if outside { model.tapOutside() } else { model.closeCard() }
        #expect(model.panel == nil && model.voice.readyNote == nil)
        for file in [capture, note] { #expect(FileManager.default.fileExists(atPath: file.path) == outside) }
        #expect(Wink.queue().isEmpty)
        guard outside else {
            #expect(model.savedDrawings.isEmpty)
            return
        }
        model.resumeDrawing(try #require(model.savedDrawings.first?.id))
        #expect(model.text == "Before" && model.attachment == capture && model.voice.readyNote == note)
        model.discardCard()
    }

    @Test func closingTheCardWhileRecordingStopsTheNoteAndKeepsIt() async throws {
        for into in [nil, try newTask()] {
            let capture = try newCapture()
            let queued = Wink.queue().count
            model.compose(capture, inConversation: into)
            #expect(model.cardConversationID == into)
            model.text = "Before"
            let note = try record()
            model.closeCard()
            model.closeCard() // while it is being saved, nothing
            #expect(await until { model.voice.readyNote == note })
            #expect(model.panel == .card && model.text == "Before" && model.attachment == capture)
            #expect(FileManager.default.fileExists(atPath: note.path) && Wink.queue().count == queued, "stopping sends nothing")
            model.discardCard()
            #expect(model.voice.readyNote == nil)
            model.fold()
        }
    }

    @Test func hidingAndTheBackgroundKeepTheNote() async throws {
        model.compose(nil)
        model.text = "Before"
        let note = try record()
        model.putAway()
        model.cancelPreparation()
        #expect(await until { model.voice.readyNote == note })
        model.resumeRecordings()
        #expect(model.text == "Before" && model.panel == .card && Wink.queue().isEmpty)
    }

    @Test func theNoteSurvivesTheAppBeingClosed() async throws {
        let capture = try newCapture()
        model.compose(capture)
        model.text = "Before"
        let note = try await stopped()
        let next = OverlayModel(state: OverlayState())
        next.restoreDraft()
        #expect(next.text == "Before" && next.attachment?.lastPathComponent == capture.lastPathComponent)
        #expect(next.voice.readyNote?.standardizedFileURL == note.standardizedFileURL)
    }

    // MARK: A conversation

    @Test func aReplyKeepsItsWordsAndNoteAndSendsBothOnce() async throws {
        let task = try newTask()
        model.openConversation(task)
        show(conversation)
        try await type("Reply")
        let note = try record()
        #expect(await until { field == nil })
        #expect(model.voice.stop {})
        #expect(await until { field != nil })
        #expect(field?.text == "Reply" && model.voice.readyNote == note && replies(task).isEmpty)
        try await type(" and more")
        model.sendReadyNote()
        #expect(replies(task).map(\.text) == ["Reply and more"] && replies(task).first?.files == ["voice.m4a"])
        #expect(model.conversationID == task && model.replyTexts[task] == "" && model.voice.readyNote == nil)
    }

    @Test func theKeyboardWaitsForATapOnTheField() async throws {
        model.openConversation(try newTask())
        show(conversation)
        #expect(await until { field != nil })
        try await Task.sleep(for: .milliseconds(700))
        #expect(field?.isFirstResponder == Platform.isMac, "there is all of it to read, and on a Mac no keyboard covers it")
    }

    @Test func discardInAConversationErasesWordsAndNote() async throws {
        let task = try newTask()
        model.openConversation(task)
        model.replyTexts[task] = "Reply"
        show(conversation)
        model.isDrawing = true
        let note = try await stopped()
        #expect(await until { field != nil })
        model.discardReply(task)
        #expect(await until { field?.text == "" })
        #expect(model.conversationID == task && model.replyTexts[task] == "" && model.voice.readyNote == nil && !model.isDrawing)
        #expect(!FileManager.default.fileExists(atPath: note.path) && replies(task).isEmpty)
    }

    @Test func closingAConversationKeepsItsNoteForIt() async throws {
        let task = try newTask()
        let other = try newTask()
        model.openConversation(task)
        model.replyTexts[task] = "Reply"
        let note = try await stopped()
        model.openConversation(other)
        #expect(model.conversationID == other && model.voice.readyNote == nil, "the note is not the other task's")
        model.openConversation(task)
        #expect(model.voice.readyNote == note)
        model.backToQueue()
        #expect(model.panel == .queue && model.voice.readyNote == nil)
        model.openConversation(task)
        model.tapOutside()
        #expect(model.panel == nil)
        model.openConversation(task)
        #expect(model.voice.readyNote == note && model.replyTexts[task] == "Reply")
        #expect(FileManager.default.fileExists(atPath: note.path))
    }

    @Test func closingAConversationWhileRecordingStopsTheNoteAndStays() async throws {
        let task = try newTask()
        model.openConversation(task)
        model.replyTexts[task] = "Reply"
        let note = try record()
        model.tapOutside() // what its ✕ does
        #expect(await until { model.voice.readyNote == note })
        #expect(model.conversationID == task && model.replyTexts[task] == "Reply" && Wink.queue().count == 1, "stopping sends nothing")
        model.tapOutside()
        #expect(model.panel == nil)
        model.openConversation(task)
        #expect(model.voice.readyNote == note)
    }

    @Test func aThreadCardGivesItsWordsAndNoteBackToTheConversation() async throws {
        let task = try newTask()
        model.compose(try newCapture(), inConversation: task)
        model.text = "Reply"
        let note = try await stopped()
        model.tapOutside()
        model.resumeDrawing(try #require(model.savedDrawings.first?.id))
        #expect(model.cardConversationID == task && model.text == "Reply" && model.voice.readyNote == note)
        model.closePanel()
        model.openConversation(task)
        #expect(model.conversationID == task && model.replyTexts[task] == "Reply" && model.voice.readyNote == note)
        // And «Discard» in that card leaves nothing in it.
        model.backToQueue()
        model.compose(try newCapture(), inConversation: task)
        model.text = "Again"
        model.discardCard()
        #expect(model.conversationID == task && model.replyTexts[task] == "")
    }

    @Test func anotherChannelFindsNothingWritten() async throws {
        let task = try newTask()
        model.openConversation(task)
        model.replyTexts[task] = "Reply"
        let reply = try await stopped()
        model.openConversation(try newTask())
        model.panel = nil
        let capture = try newCapture()
        model.compose(capture)
        model.text = "Before"
        let note = try await stopped()
        state.resolve(task)
        #expect(!state.resolved.isEmpty)
        state.leaveChannel()
        #expect(
            model.panel == nil && model.text.isEmpty && model.replyTexts.isEmpty && model.voice.readyNote == nil && state.resolved.isEmpty
        )
        for file in [reply, note, capture] { #expect(!FileManager.default.fileExists(atPath: file.path)) }
        #expect(Draft.load() == nil && OverlayState().resolved.isEmpty)
        model.openConversation(task)
        #expect(model.voice.readyNote == nil)
        model.panel = nil
        model.toggleChat()
        #expect(model.text.isEmpty && model.attachment == nil && model.voice.readyNote == nil)
    }

    // MARK: Tools

    private var card: AnyView { AnyView(Card(model: model, voice: model.voice, state: state)) }
    private var conversation: AnyView {
        AnyView(
            ForEach(state.items.filter { $0.id == model.conversationID }) { item in
                ConversationCard(model: model, voice: model.voice, state: state, item: item)
            }
        )
    }

    private func show(_ view: AnyView) {
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
    }

    private var field: UITextView? {
        func find(_ view: UIView) -> UITextView? {
            if let text = view as? UITextView, text.isEditable { return text }
            return view.subviews.lazy.compactMap(find).first
        }
        return find(window)
    }

    private func type(_ words: String) async throws {
        #expect(await until { field != nil })
        // In a conversation it waits for a tap.
        if model.conversationID != nil { field?.becomeFirstResponder() }
        #expect(await until { self.field?.isFirstResponder == true })
        let editor = try #require(self.field)
        editor.selectedRange = NSRange(location: editor.text.utf16.count, length: 0)
        editor.insertText(words)
        try await Task.sleep(for: .milliseconds(50))
    }

    private func until(_ done: () -> Bool) async -> Bool {
        for _ in 0..<1000 {
            if done() { return true }
            try? await Task.sleep(for: .milliseconds(20))
        }
        return done()
    }

    private func newCapture() throws -> URL {
        let url = RecordingFile.capture(in: Wink.folder)
        let image = UIGraphicsImageRenderer(size: CGSize(width: 20, height: 40)).image {
            $0.fill(CGRect(x: 0, y: 0, width: 20, height: 40))
        }
        try #require(image.pngData()).write(to: url)
        return url
    }

    private func newTask() throws -> String {
        let id = try #require(Wink.task("A task"))
        state.reload()
        try #require(state.items.contains { $0.id == id })
        return id
    }

    private func replies(_ task: String) -> [Wink.Queued] { Wink.queue().filter { Wink.instruction($0.id)?.thread == task } }

    /// A recording under way, with a second of real AAC already in its file.
    private func record() throws -> URL {
        let url = try VoiceNote.makeFile()
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1]
        let recorder = try AVAudioRecorder(url: url, settings: settings)
        do {
            let file = try AVAudioFile(forWriting: url, settings: settings)
            let buffer = try #require(AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 44_100))
            buffer.frameLength = buffer.frameCapacity
            try file.write(from: buffer)
        }
        let session = AVAudioSession.sharedInstance()
        model.voice.begin(NoteRecording(recorder: recorder, previousSettings: NoteRecording.SessionSettings(of: session)))
        return url
    }

    /// The same, stopped and ready.
    @discardableResult private func stopped() async throws -> URL {
        let note = try record()
        #expect(model.voice.stop {})
        try #require(await until { model.voice.readyNote == note })
        return note
    }
}
#endif
