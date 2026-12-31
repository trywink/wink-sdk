#if os(iOS)
import SwiftUI
import Testing
import UIKit
import WinkProtocol
@testable import Wink

/// Capture asks where first.
///
/// Run on a simulator.
@Suite(.serialized, .sharesWink) @MainActor struct CapturePickTests {
    let state = OverlayState()
    let model: OverlayModel
    private let zone = Instruction.Recording.Zone(x: 20, y: 40, width: 100, height: 61)

    init() {
        Wink.cloudAddress = "" // nothing to pair with: what is sent waits in the queue
        try? FileManager.default.removeItem(at: Wink.outbox)
        Draft.clear()
        model = OverlayModel(state: state)
        model.stage = CGSize(width: 390, height: 844)
    }

    @Test func recordingPickerDoesNotEraseWaitingCapturesOnRestart() throws {
        let folder = Wink.folder
        let files = [RecordingFile.capture(in: folder), RecordingFile.capture(in: folder)]
        defer {
            Draft.clear()
            for file in files { RecordingFile.discardDraft(file, in: folder) }
        }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for file in files { try Data([1]).write(to: file) }
        model.compose(files[0])
        model.text = "Compare"
        model.closeCard()
        model.keptCard = model.parkedCard
        model.parkedCard = nil
        model.compose(files[1])
        model.closeCard()
        model.toggleRecording()
        #expect(model.isChoosingZone)
        RecordingFile.clearOrphans(in: folder)
        let next = OverlayModel(state: OverlayState())
        next.restoreDraft()
        #expect(next.text == "Compare")
        #expect(next.cardMedia.files == files)
    }

    @Test func multipleCapturesSurviveCleanupInOrder() throws {
        let folder = Wink.folder
        let video = RecordingFile.movie(in: folder)
        let first = RecordingFile.capture(in: folder)
        let second = RecordingFile.capture(in: folder)
        let orphan = RecordingFile.capture(in: folder)
        let files = [video, first, second, orphan]
        defer {
            Draft.clear()
            for file in files { RecordingFile.discardDraft(file, in: folder) }
        }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for file in files { try Data([1]).write(to: file) }
        Draft(
            text: "Check both",
            attachment: video.lastPathComponent,
            additionalAttachments: [
                second.lastPathComponent, first.lastPathComponent, second.lastPathComponent,
                "../" + orphan.lastPathComponent,
            ]
        ).save()
        RecordingFile.clearOrphans(in: folder)
        let restored = try #require(Draft.load())
        #expect(restored.attachmentFile == video)
        #expect(restored.additionalAttachmentFiles == [second, first])
        #expect(!FileManager.default.fileExists(atPath: orphan.path))
        let legacy = try JSONDecoder().decode(Draft.self, from: Data(#"{"text":"Before"}"#.utf8))
        #expect(legacy.additionalAttachmentFiles.isEmpty)
    }

    @Test func cancelledWhatWasOpenIsAsItWas() throws {
        model.isOpen = true
        model.startCapture()
        #expect(model.isCapturing && HitAreas.isChoosingZone)
        model.cancelCapture()
        #expect(!model.isCapturing && !HitAreas.isChoosingZone && model.isOpen)

        // A half-written card with its capture.
        let file = try newCapture()
        model.compose(file, details: AttachmentDetails(view: .init(width: 390, height: 844, zone: zone)))
        model.text = "Half written"
        model.startCapture()
        model.cancelCapture()
        #expect(model.panel == .card && model.text == "Half written" && model.attachment == file)
        #expect(FileManager.default.fileExists(atPath: file.path))
        model.closePanel()

        // A conversation, and one being edited.
        let task = try #require(Wink.task("A task"))
        state.reload()
        model.openConversation(task)
        model.replyTexts[task] = "Reply"
        model.startCapture(inConversation: task)
        #expect(model.conversationID == task)
        model.cancelZone()
        #expect(model.conversationID == task && model.replyTexts[task] == "Reply")
        model.closePanel()
        model.edit(try #require(state.items.first { $0.id == task }))
        model.text = "Changed"
        model.startCapture()
        model.cancelCapture()
        #expect(model.editedItem?.id == task && model.text == "Changed")
        model.closePanel()
    }

    @Test func aLineKeepsAsking() {
        model.startCapture()
        model.markedZone = CGRect(x: 0, y: 0, width: 100, height: 2)
        model.takeCapture(of: nil)
        #expect(model.isCapturing && model.markedZone == nil)
        model.cancelCapture()
    }

    @Test func recordingAsksAsCaptureDoes() {
        model.isOpen = true
        model.toggleRecording()
        #expect(model.isChoosingZone && !model.isCapturing && HitAreas.isChoosingZone)
        // A line is neither a tap nor an area: nothing starts, and it is marked again.
        model.markedZone = CGRect(x: 0, y: 0, width: 100, height: 2)
        model.take(marked: CaptureArea(from: .zero, to: CGPoint(x: 100, y: 2), in: model.stage, scale: 3))
        #expect(model.isChoosingZone && model.markedZone == nil)
        model.cancelZone()
        #expect(!model.isChoosingZone && !HitAreas.isChoosingZone && model.screenRecording.phase == .idle)
        // The same call for Capture takes the picture.
        model.startCapture()
        model.take(marked: .whole)
        #expect(!model.isCapturing && state.isHidingTools)
        state.isHidden = true // and lets it go
        state.isHidden = false
    }

    @Test func hidingEndsIt() {
        model.startCapture()
        state.isHidden = true
        #expect(!model.isCapturing)
        state.isHidden = false
        model.startCapture()
        model.panel = .queue
        #expect(!model.isCapturing, "another panel took its place")
        model.closePanel()
    }

    @Test func theAreaTravelsWithItsPicture() throws {
        let view = Instruction.View(width: 390, height: 844, scale: 3, zone: zone)
        model.compose(try newCapture(), details: AttachmentDetails(view: view))
        // The card survives the app being closed, with its area.
        #expect(Draft.load()?.view == view && Draft.load()?.recording == nil)
        let next = OverlayModel(state: OverlayState())
        next.restoreDraft()
        #expect(next.panel == .card && Draft.load()?.view == view)
        next.closePanel()
    }

    @Test func theAreaIsInTheManifest() async throws {
        let view = Instruction.View(width: 390, height: 844, scale: 3, zone: zone)
        model.compose(try newCapture(), details: AttachmentDetails(view: view))
        model.submitCard()
        try await eventually { model.panel == nil }
        state.reload()
        let sent = try #require(state.items.first?.instruction)
        #expect(sent.view == view && sent.recording == nil && sent.attachments?.count == 1)
        // Edited with a capture of everything, it has no area any more.
        #expect(Wink.rewrite(sent.id, text: "", replacing: .init(file: try newCapture(), view: nil, recording: nil)))
        #expect(Wink.instruction(sent.id)?.view == nil)
    }

    /// The pixels need a window in a scene, which the tests have not: only the size is checked.
    @Test func thePictureIsAsBigAsTheArea() {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 300))
        let (whole, none) = Wink.picture(of: window, .whole)
        #expect(none == nil && whole.size == window.bounds.size)
        let (cut, view) = Wink.picture(of: window, .area(zone))
        #expect(view?.zone == zone && view?.width == 200 && view?.height == 300 && view?.scale == UIScreen.main.scale)
        #expect(cut.size == CGSize(width: 100, height: 61))
        // An odd number of points: at three pixels each, the last one goes, so that the rows are even.
        let (odd, _) = Wink.picture(of: UIWindow(frame: CGRect(x: 0, y: 0, width: 200, height: 301)), .whole)
        #expect(odd.size == CGSize(width: 200, height: UIScreen.main.scale == 3 ? 300 : 301))
    }

    private func newCapture() throws -> URL {
        let url = RecordingFile.capture(in: Wink.folder)
        try #require(UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { _ in }.pngData()).write(to: url)
        return url
    }
}
#endif
