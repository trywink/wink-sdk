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
        #expect(model.panel == nil && model.parkedCard == nil)
        #expect(StoredDrawing.loadAll().isEmpty && Draft.load() == nil)
        #expect(!FileManager.default.fileExists(atPath: file.path))
        #expect(Wink.queue() == before)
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
