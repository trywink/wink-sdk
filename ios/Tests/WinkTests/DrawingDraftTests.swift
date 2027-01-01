#if os(iOS)
import Foundation
import Testing
@testable import Wink

@Suite(.serialized, .sharesWink) @MainActor struct DrawingDraftTests {
    init() {
        Wink.cloudAddress = ""
        Draft.clear()
        StoredDrawing.clear()
    }

    private func capture() throws -> URL {
        try FileManager.default.createDirectory(at: Wink.folder, withIntermediateDirectories: true)
        let file = RecordingFile.capture(in: Wink.folder)
        try Data([1]).write(to: file)
        return file
    }

    @Test func onlySceneRotationErasesLiveInkAndLeavesSavedDrawingsAlone() throws {
        let file = try capture()
        defer {
            StoredDrawing.clear()
            Canvas.erase()
            RecordingFile.discardDraft(file, in: Wink.folder)
        }
        let saved = StoredDrawing(card: SavedCard(text: "Keep", media: CardMedia(files: [file])))
        try StoredDrawing.save([saved])
        let model = OverlayModel(state: Wink.state)
        let portrait = CGSize(width: 402, height: 874)
        let wide = CGSize(width: 874, height: 402)
        model.toggleDrawing()
        Wink.state.hasStrokes = true
        model.stage = portrait
        model.updateOrientation(scene: "one", orientation: .portrait)
        model.keyboardTop = 320
        model.updateOrientation(scene: "one", orientation: .portraitUpsideDown)
        model.stage = wide
        model.updateOrientation(scene: "one", orientation: .portraitUpsideDown)
        model.updateOrientation(scene: "one", orientation: .unknown)
        #expect(Wink.state.hasStrokes && model.isDrawing)
        model.updateOrientation(scene: "two", orientation: .landscapeLeft)
        model.updateOrientation(scene: "two", orientation: .landscapeRight)
        model.stage = portrait
        model.updateOrientation(scene: "two", orientation: .landscapeRight)
        #expect(Wink.state.hasStrokes && model.isDrawing)
        model.updateOrientation(scene: "two", orientation: .portrait)
        #expect(!Wink.state.hasStrokes && !model.isDrawing && !model.isOpen)
        model.toggleDrawing()
        Wink.state.hasStrokes = true
        model.updateOrientation(scene: "two", orientation: .landscapeLeft)
        #expect(!Wink.state.hasStrokes && !model.isDrawing && !model.isOpen)
        #expect(model.savedDrawings.map(\.id) == [saved.id])
        #expect(StoredDrawing.loadAll().map(\.id) == [saved.id])
        #expect(FileManager.default.fileExists(atPath: file.path))
    }

    @Test func closeDoesNotSaveSendOrErase() throws {
        let file = try capture()
        defer { Canvas.erase() }
        let before = Wink.queue()
        let model = OverlayModel(state: Wink.state)
        Wink.state.hasStrokes = true
        model.compose(file)
        model.text = "Do not send"
        model.closeCard()
        #expect(Wink.state.hasStrokes)
        #expect(model.isDrawing && model.showsDrawingBar && !model.isOpen)
        #expect(model.panel == nil && model.parkedCard == nil)
        #expect(StoredDrawing.loadAll().isEmpty && Draft.load() == nil)
        #expect(!FileManager.default.fileExists(atPath: file.path))
        #expect(Wink.queue() == before)
    }

    @Test func revocationDeletesArchivedAudioButKeepsThePicture() throws {
        let file = try capture()
        let note = try VoiceNote.makeFile()
        defer {
            StoredDrawing.clear()
            VoiceNote.discard(note)
            RecordingFile.discardDraft(file, in: Wink.folder)
        }
        try Data([1]).write(to: note)
        let card = SavedCard(text: "Keep", media: CardMedia(files: [file]), note: note)
        try StoredDrawing.save([StoredDrawing(card: card)])
        let model = OverlayModel(state: Wink.state)
        model.refreshMicrophone(support: .init(hasVoice: false, isRevoked: true))
        #expect(model.savedDrawings.first?.card.note == nil)
        #expect(!FileManager.default.fileExists(atPath: note.path))
        let restored = try #require(StoredDrawing.loadAll().first)
        #expect(restored.card.note == nil && restored.card.text == "Keep")
        #expect(restored.card.media.files == [file])
    }

    @Test(arguments: [false, true])
    func reopenedReplySurvivesRestartInItsOriginalThread(parked: Bool) throws {
        let thread = try #require(Wink.task("Original thread"))
        let file = try capture()
        defer {
            Wink.courier.record.remove(thread, from: .outbox, .madeOffline)
            StoredDrawing.clear()
            Draft.clear()
            RecordingFile.discardDraft(file, in: Wink.folder)
        }
        let card = SavedCard(text: "Reply", conversationID: thread, media: CardMedia(files: [file]))
        let stored = StoredDrawing(card: card)
        try StoredDrawing.save([stored])
        let first = OverlayModel(state: Wink.state)
        if parked { first.parkedCard = SavedCard(text: "Another draft") }
        first.toggleQueue()
        first.resumeDrawing(stored.id)
        first.text = "Updated reply"
        RecordingFile.clearOrphans(in: Wink.folder)
        let next = OverlayModel(state: Wink.state)
        next.restoreDraft()
        #expect(next.cardConversationID == thread)
        #expect(next.text == "Updated reply")
        #expect(next.shownAttachments == [file])
        #expect(next.savedDrawings.map { $0.card.text } == (parked ? ["Another draft"] : []))
    }

    @Test func savedPicturesStaySeparateUntilExplicitSend() throws {
        let files = try [capture(), capture()]
        let before = Wink.queue()
        defer {
            StoredDrawing.clear()
            Draft.clear()
            Canvas.erase()
            for file in files { RecordingFile.discardDraft(file, in: Wink.folder) }
        }
        let model = OverlayModel(state: Wink.state)
        for (index, file) in files.enumerated() {
            Wink.state.hasStrokes = true
            model.compose(file)
            model.text = "Picture \(index)"
            model.tapOutside()
            #expect(!Wink.state.hasStrokes)
        }
        #expect(Wink.queue() == before)
        RecordingFile.clearOrphans(in: Wink.folder)
        let restored = OverlayModel(state: Wink.state)
        #expect(restored.savedDrawings.count == 2)
        for (index, file) in files.enumerated() {
            let item = try #require(restored.savedDrawings.first { $0.card.text == "Picture \(index)" })
            restored.toggleQueue()
            restored.resumeDrawing(item.id)
            #expect(restored.cardMedia.files == [file])
            #expect(restored.text == item.card.text)
            restored.discardCard()
        }
        #expect(StoredDrawing.loadAll().isEmpty)
        #expect(Wink.queue() == before)
    }
}
#endif
