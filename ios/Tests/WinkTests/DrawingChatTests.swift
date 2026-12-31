#if os(iOS)
import SwiftUI
import Testing
import UIKit
@testable import Wink

@Suite(.serialized, .sharesWink) @MainActor struct DrawingChatTests {
    let state = OverlayState()
    let model: OverlayModel

    init() {
        Wink.cloudAddress = ""
        Draft.clear()
        StoredDrawing.clear()
        model = OverlayModel(state: state)
        model.stage = CGSize(width: 390, height: 844)
    }

    @Test func drawingOffersWritingWithoutOpeningTheCard() {
        model.isOpen = true
        model.toggleDrawing()
        #expect(model.isDrawing && model.isBarMini && !model.isOpen)
        state.isStroking = true
        state.hasStrokes = true
        state.isStroking = false
        #expect(model.panel == nil && model.pendingCapture == nil && model.isDrawing)
        model.toggleOpen()
        #expect(model.isOpen && !model.isBarMini)
        model.toggleDrawing()
        #expect(!model.isDrawing && state.hasStrokes)
    }

    @Test func chatWaitsForTheDrawingEvenAfterLeavingDrawMode() async {
        let before = Wink.queue()
        model.toggleDrawing()
        state.hasStrokes = true
        model.toggleDrawing()
        model.toggleChat()
        #expect(model.pendingCapture != nil && model.panel == nil)
        #expect(!model.press(.send))
        await model.pendingCapture?.value
        // A test without a scene must not silently open a text-only card.
        #expect(model.panel == nil && model.pendingCapture == nil && state.hasStrokes)
        #expect(model.recordingFailure == .cannotCapture)
        #expect(Wink.queue() == before)
    }

    @Test func closingAndReopeningRestoresBothCaptures() throws {
        let first = RecordingFile.capture(in: Wink.folder)
        let second = RecordingFile.capture(in: Wink.folder)
        defer { for file in [first, second] { try? FileManager.default.removeItem(at: file) } }
        try Data([1]).write(to: first)
        try Data([2]).write(to: second)
        model.compose(first)
        model.text = "Review both"
        model.keptCard = model.openCard
        model.compose(second)
        model.tapOutside()
        model.resumeDrawing(try #require(model.savedDrawings.first?.id))
        #expect(model.text == "Review both" && model.attachment == first)
        #expect(Draft.load()?.additionalAttachmentFiles == [second])
        model.discardCard()
        for file in [first, second] { #expect(!FileManager.default.fileExists(atPath: file.path)) }
    }

    @Test(arguments: [false, true]) func stoppingDrawingKeepsTheOriginalThread(returnToThread: Bool) throws {
        let id = try #require(Wink.task("Keep the address"))
        defer { try? FileManager.default.removeItem(at: Wink.outbox.appendingPathComponent(id)) }
        state.reload()
        model.openConversation(id)
        model.replyTexts[id] = "Still in A"
        model.startDrawing(inConversation: id)
        state.hasStrokes = true
        if returnToThread {
            model.toggleOpen()
            #expect(model.conversationID == id)
            model.fold()
        }
        model.toggleDrawing()
        model.toggleOpen()
        #expect(model.drawingConversationID == id && model.isOpen)
        model.clearDrawing()
        #expect(model.drawingConversationID == nil)
    }

    @Test func noStrokesOpensTheOrdinaryChat() {
        model.toggleDrawing()
        model.toggleChat()
        #expect(model.panel == .card && model.attachment == nil && model.pendingCapture == nil)
        model.closeCard()
    }

    @Test func drawingAgainPutsThePreviousCaptureAndWordsInLocalDrafts() throws {
        let file = RecordingFile.capture(in: Wink.folder)
        try Data([1]).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        model.compose(file)
        model.text = "Keep this"
        model.toggleDrawing()
        #expect(model.isDrawing && model.panel == nil && !state.hasStrokes)
        model.toggleChat()
        #expect(model.panel == .card && model.attachment == nil && model.text.isEmpty)
        model.resumeDrawing(try #require(model.savedDrawings.first?.id))
        #expect(model.panel == .card && model.attachment == file && model.text == "Keep this")
        #expect(model.pendingCapture == nil && FileManager.default.fileExists(atPath: file.path))
        model.closeCard()
    }

    @Test func writeKeepsTheCardThatWasBesideTheBar() throws {
        let file = RecordingFile.movie(in: Wink.folder)
        try Data([2]).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        model.compose(file)
        model.text = "Review this movie"
        model.toggleDrawing()
        model.toggleChat()
        #expect(model.panel == .card && model.text == "Review this movie")
        #expect(model.attachment == file && model.pendingCapture == nil && FileManager.default.fileExists(atPath: file.path))
        model.closeCard()
    }

    @Test func changingChannelsCancelsThePicture() async {
        model.toggleDrawing()
        state.hasStrokes = true
        model.toggleChat()
        let pending = model.pendingCapture
        state.leaveChannel()
        await pending?.value
        #expect(pending?.isCancelled == true)
        #expect(!model.isDrawing && model.panel == nil && model.pendingCapture == nil)
        #expect(model.recordingFailure == nil && Draft.load() == nil)
    }

    @Test func writingBeforeDrawingReturnsToTheSameConversation() throws {
        let id = try #require(Wink.task("Existing thread"))
        defer { try? FileManager.default.removeItem(at: Wink.outbox.appendingPathComponent(id)) }
        state.reload()
        model.openConversation(id)
        model.replyTexts[id] = "Unsent reply"
        model.startDrawing(inConversation: id)
        #expect(model.showsDrawingBar && model.panel == nil)
        model.toggleChat()
        #expect(model.conversationID == id && model.replyTexts[id] == "Unsent reply" && model.pendingCapture == nil)
        model.closePanel()
    }

    @Test func reopenedFilesAreSentInOrderWithTheSameMovieDetails() throws {
        let before = Set(Wink.queue().map(\.id))
        let first = try picture(.red)
        let second = try picture(.green)
        let movie = RecordingFile.movie(in: Wink.folder)
        let note = try VoiceNote.makeFile()
        let files = [movie, first, second, note]
        defer {
            VoiceNote.discard(note)
            for file in files { RecordingFile.discardDraft(file, in: Wink.folder) }
        }
        try Data([2]).write(to: movie)
        try Data([3]).write(to: note)
        let data = try files.map { try Data(contentsOf: $0) }
        let details = AttachmentDetails(recording: .init(kind: "screen", duration: 3), view: .init(width: 402, height: 874, scale: 3))
        model.compose(first)
        model.keptCard = model.openCard
        model.compose(movie, details: details)
        model.keptCard = model.openCard
        model.compose(second)
        model.voice.attach(note)
        model.text = "Review all"
        #expect(model.cardMedia.files == [movie, first, second])
        #expect(model.attachmentDetails?.recording == details.recording)
        model.tapOutside()
        RecordingFile.clearOrphans(in: Wink.folder)
        let reopened = OverlayModel(state: OverlayState())
        reopened.resumeDrawing(try #require(reopened.savedDrawings.first?.id))
        #expect(reopened.shownAttachments == [movie, first, second])
        #expect(reopened.voice.readyNote == note && reopened.text == "Review all")
        #expect(Set(Wink.queue().map(\.id)) == before)
        #expect(reopened.submitVoiceNote())
        let added = Wink.queue().filter { !before.contains($0.id) }
        #expect(added.count == 1)
        let sent = try #require(added.first)
        defer { Wink.courier.record.remove(sent.id, from: .outbox, .madeOffline) }
        let manifest = try #require(Wink.instruction(sent.id))
        #expect(manifest.view == details.view && manifest.recording == details.recording)
        #expect(sent.files == files.map(\.lastPathComponent))
        let copies = sent.files.map { Wink.outbox.appendingPathComponent(sent.id).appendingPathComponent($0) }
        let queued = try copies.map { try Data(contentsOf: $0) }
        #expect(queued == data && Draft.load() == nil)
        for file in files { #expect(!FileManager.default.fileExists(atPath: file.path)) }
    }

    @Test func aClosedReplyKeepsBothPicturesInItsOwnConversation() throws {
        let first = try picture(.blue)
        let second = try picture(.yellow)
        let a = try #require(Wink.task("A"))
        let b = try #require(Wink.task("B"))
        defer {
            for id in [a, b] { Wink.courier.record.remove(id, from: .outbox, .madeOffline) }
            for file in [first, second] { RecordingFile.discardDraft(file, in: Wink.folder) }
        }
        state.reload()
        model.replyTexts[a] = "For A"
        model.compose(first, inConversation: a)
        model.keptCard = model.openCard
        model.compose(second, inConversation: a)
        #expect(model.cardConversationID == a && model.text == "For A")
        #expect(model.shownAttachments == [first, second])
        model.tapOutside()
        model.openConversation(b)
        #expect(model.previewFiles.isEmpty && model.replyTexts[b] == nil)
        model.resumeDrawing(try #require(model.savedDrawings.first?.id))
        #expect(model.cardConversationID == a && model.text == "For A")
        model.closePanel()
        model.openConversation(a)
        #expect(model.previewFiles == [first, second])
        #expect(model.sendReply(in: a))
        let sent = try #require(state.messages[a]?.first)
        defer { Wink.courier.record.remove(sent.id, from: .outbox, .madeOffline) }
        #expect(sent.instruction.thread == a && sent.instruction.text == "For A")
        #expect(sent.instruction.attachments?.map(\.name) == [first.lastPathComponent, second.lastPathComponent])
        #expect(model.previewFiles.isEmpty && model.replyTexts[a] == "")
    }

    @Test func attachmentLimitsKeepTheExistingFiles() throws {
        let files = (0..<32).map { _ in RecordingFile.capture(in: Wink.folder) }
        let note = try VoiceNote.makeFile()
        defer { VoiceNote.discard(note) }
        model.compose(nil)
        model.cardMedia.files = files
        model.toggleVoiceNote()
        #expect(model.recordingFailure == .tooManyAttachments && model.voiceRequest == nil)
        #expect(!model.canSendFiles(files + [note]))
        model.recordingFailure = nil
        model.startCapture()
        #expect(model.recordingFailure == .tooManyAttachments && !model.isCapturing)
        #expect(model.cardMedia.files == files)
        model.cardMedia.files = [RecordingFile.movie(in: Wink.folder)]
        model.toggleRecording()
        #expect(model.recordingFailure == .alreadyHasMovie && model.screenRecording.phase == .idle)
        model.discardCard()
    }

    @Test func editingAnExistingGroupOnlyChangesItsText() throws {
        let files = try [picture(.red), picture(.green)]
        let id = try #require(Wink.task("Before", attachments: files))
        defer {
            Wink.courier.record.remove(id, from: .outbox, .madeOffline)
            for file in files { RecordingFile.discardDraft(file, in: Wink.folder) }
        }
        state.reload()
        model.edit(try #require(state.items.first { $0.id == id }))
        model.startCapture()
        #expect(model.recordingFailure == .cannotReplaceGroup && !model.isCapturing)
        #expect(model.shownAttachments.count == 2)
        model.text = "After"
        #expect(model.send())
        let updated = try #require(Wink.instruction(id))
        #expect(updated.text == "After")
        #expect(updated.attachments?.map(\.name) == files.map(\.lastPathComponent))
    }

    private func picture(_ color: UIColor) throws -> URL {
        let url = RecordingFile.capture(in: Wink.folder)
        let size = CGSize(width: 14, height: 14)
        let bytes = UIGraphicsImageRenderer(size: size).pngData { context in
            color.setFill()
            context.fill(CGRect(origin: .zero, size: size))
        }
        try bytes.write(to: url)
        return url
    }

    @Test func aFreshDrawingKeepsTheReplyDestinationUntilANewChatIsOpened() throws {
        let id = try #require(Wink.task("Original thread"))
        let first = try picture(.red)
        let second = try picture(.green)
        defer {
            Wink.courier.record.remove(id, from: .outbox, .madeOffline)
            for file in [first, second] { RecordingFile.discardDraft(file, in: Wink.folder) }
            StoredDrawing.clear()
        }
        state.reload()
        model.startDrawing(inConversation: id)
        state.hasStrokes = true
        model.stopDrawing()
        model.compose(first, inConversation: id)
        model.text = "First"
        model.tapOutside()
        model.toggleDrawing()
        #expect(model.drawingConversationID == id && !state.hasStrokes)
        state.hasStrokes = true
        model.stopDrawing()
        model.compose(second, inConversation: id)
        #expect(model.text.isEmpty && model.shownAttachments == [second])
        #expect(model.send())
        let reply = try #require(state.messages[id]?.first)
        defer { Wink.courier.record.remove(reply.id, from: .outbox, .madeOffline) }
        #expect(reply.instruction.thread == id && reply.instruction.attachments?.map(\.name) == [second.lastPathComponent])
        #expect(!state.hasStrokes && model.drawingConversationID == nil)
        model.resumeDrawing(try #require(model.savedDrawings.first?.id))
        #expect(model.cardConversationID == id && model.shownAttachments == [first] && model.text == "First")
        model.tapOutside()
        model.toggleChat()
        model.closeCard()
        model.toggleDrawing()
        #expect(model.drawingConversationID == nil)
    }

    @Test func aTouchOutsideTheSideCardMovesItsCaptureToDrafts() throws {
        model.stage = CGSize(width: 1024, height: 768)
        let file = try picture(.red)
        defer { RecordingFile.discardDraft(file, in: Wink.folder) }
        state.hasStrokes = true
        model.compose(file)
        model.text = "Keep the sidebar"
        #expect(model.closesOnTapOutside && HitAreas.isModal)
        model.appTouched()
        #expect(model.panel == nil && !state.hasStrokes && !HitAreas.isModal)
        let saved = try #require(model.savedDrawings.first)
        #expect(saved.card.media.files == [file] && saved.card.text == "Keep the sidebar")
        model.resumeDrawing(saved.id)
        model.discardCard()
    }

    @Test(arguments: [false, true]) func closingFromTheWideBarPutsAllPicturesAway(inbox: Bool) throws {
        let first = try picture(.red)
        let second = try picture(.green)
        model.compose(first)
        model.keptCard = model.openCard
        model.compose(second)
        model.text = "Two"
        if inbox { model.toggleQueue() } else { model.toggleChat() }
        model.resumeDrawing(try #require(model.savedDrawings.first?.id))
        #expect(model.text == "Two" && model.cardMedia.files == [first, second])
        #expect(Draft.load()?.additionalAttachmentFiles == [second])
        model.discardCard()
        for file in [first, second] { #expect(!FileManager.default.fileExists(atPath: file.path)) }
    }

    @Test func anotherConversationCannotTakeTheDrawing() throws {
        let a = try #require(Wink.task("Drawing here"))
        let b = try #require(Wink.task("Another thread"))
        defer {
            for id in [a, b] { Wink.courier.record.remove(id, from: .outbox, .madeOffline) }
        }
        state.reload()
        model.openConversation(a)
        model.replyTexts[a] = "For A"
        model.startDrawing(inConversation: a)
        state.hasStrokes = true
        model.toggleOpen()
        #expect(model.conversationID == a)
        model.backToQueue()
        model.openConversation(b)
        model.startDrawing(inConversation: b)
        model.toggleChat()
        model.startCapture(inConversation: b)
        model.toggleRecording(inConversation: b)
        model.eraseStrokes()
        #expect(model.conversationID == b && model.drawingConversationID == a)
        #expect(model.pendingCapture == nil && !model.isCapturing && !model.isChoosingZone)
        #expect(model.replyTexts[a] == "For A" && model.replyMedia[b] == nil)
        model.clearDrawing()
    }

    @Test func anotherConversationCannotEraseTheDrawing() throws {
        let a = try #require(Wink.task("Drawing here"))
        let b = try #require(Wink.task("Text here"))
        defer {
            for id in [a, b] { Wink.courier.record.remove(id, from: .outbox, .madeOffline) }
        }
        state.reload()
        model.startDrawing(inConversation: a)
        state.hasStrokes = true
        model.stopDrawing()
        model.openConversation(b)
        model.discardReply(b)
        #expect(model.drawingConversationID == a)
        model.replyTexts[b] = "For B"
        #expect(model.sendReply(in: b))
        let sent = try #require(state.messages[b]?.first)
        defer { Wink.courier.record.remove(sent.id, from: .outbox, .madeOffline) }
        #expect(model.drawingConversationID == a && sent.instruction.attachments == nil)
        model.clearDrawing()
    }

    @Test(arguments: [false, true]) func closingACaptureWhileRecordingKeepsBothPictures(saveMovie: Bool) throws {
        let first = try picture(.red)
        let second = try picture(.green)
        let movie = RecordingFile.movie(in: Wink.folder)
        defer { for file in [first, second, movie] { RecordingFile.discardDraft(file, in: Wink.folder) } }
        model.compose(first)
        model.text = "Before"
        model.toggleRecording()
        try beginSilentRecording()
        model.compose(second)
        model.text = "During"
        model.closePanel()
        #expect(FileManager.default.fileExists(atPath: second.path))
        #expect(Draft.load()?.additionalAttachmentFiles == [second] && Draft.load()?.text == "During")
        model.screenRecording = ScreenRecording()
        if saveMovie {
            try Data([2]).write(to: movie)
            model.composeRecording(movie, details: movieDetails)
        } else {
            model.giveBackRecordingCard()
        }
        let expected = saveMovie ? [movie, first, second] : [first, second]
        #expect(model.text == "During" && model.shownAttachments == expected)
        #expect(model.attachmentDetails?.recording == (saveMovie ? movieDetails.recording : nil))
        #expect(Draft.load()?.additionalAttachmentFiles == Array(expected.dropFirst()))
        model.discardCard()
    }

    @Test(arguments: [false, true]) func recordingAReplyPutsAwayTheOpenNewTask(saveMovie: Bool) throws {
        let first = try picture(.red)
        let second = try picture(.green)
        let movie = RecordingFile.movie(in: Wink.folder)
        let id = try #require(Wink.task("A"))
        defer {
            Wink.courier.record.remove(id, from: .outbox, .madeOffline)
            for file in [first, second, movie] { RecordingFile.discardDraft(file, in: Wink.folder) }
        }
        state.reload()
        model.openConversation(id)
        model.replyTexts[id] = "For A"
        model.toggleRecording(inConversation: id)
        try beginSilentRecording()
        model.compose(first)
        model.keptCard = model.openCard
        model.compose(second)
        model.text = "New task"
        model.screenRecording = ScreenRecording()
        if saveMovie {
            try Data([2]).write(to: movie)
            model.composeRecording(movie, details: movieDetails)
            #expect(model.cardConversationID == id && model.shownAttachments == [movie])
            #expect(model.text == "For A")
            model.closeCard()
        } else {
            model.giveBackRecordingCard()
        }
        #expect(model.conversationID == id && model.replyTexts[id] == "For A")
        model.fold()
        model.toggleChat()
        #expect(model.text == "New task" && model.shownAttachments == [first, second])
        #expect(model.cardConversationID == nil)
        for file in [first, second] { #expect(FileManager.default.fileExists(atPath: file.path)) }
        model.discardCard()
    }

    @Test(arguments: [false, true]) func recordingFromTheSidebarUsesTheLatestReply(discard: Bool) throws {
        let first = try picture(.red)
        let second = try picture(.green)
        let movie = RecordingFile.movie(in: Wink.folder)
        let id = try #require(Wink.task("A"))
        defer {
            Wink.courier.record.remove(id, from: .outbox, .madeOffline)
            for file in [first, second, movie] { RecordingFile.discardDraft(file, in: Wink.folder) }
        }
        try Data([2]).write(to: movie)
        state.reload()
        model.compose(first, inConversation: id)
        model.text = "Original"
        model.toggleRecording()
        try beginSilentRecording()
        #expect(model.recordingConversationID == id && model.recordingCard == nil)
        model.openConversation(id)
        #expect(model.previewFiles == [first])
        model.compose(second, inConversation: id)
        model.text = "Updated"
        if discard { model.discardCard() } else { model.closePanel() }
        model.screenRecording = ScreenRecording()
        model.composeRecording(movie, details: movieDetails)
        #expect(model.cardConversationID == id && model.text == (discard ? "" : "Updated"))
        #expect(model.shownAttachments == (discard ? [movie] : [movie, first, second]))
        for file in [first, second] { #expect(FileManager.default.fileExists(atPath: file.path) == !discard) }
        model.discardCard()
    }

    private func beginSilentRecording() throws {
        let prepared = model.screenRecording.prepare(area: nil, access: .denied, isAvailable: true)
        let started = model.screenRecording.didStart(.started(isMicrophoneOn: false), access: .denied)
        try #require(prepared && started == .record)
    }

    private var movieDetails: AttachmentDetails {
        AttachmentDetails(recording: .init(kind: "screen", duration: 3), view: .init(width: 402, height: 874, scale: 3))
    }

    @Test func recordingKeepsItsOwnSmallBarAndDoesNotTakeAStill() {
        model.screenRecording.open(access: .denied)
        let prepared = model.screenRecording.prepare(area: nil, access: .denied, isAvailable: true)
        let started = model.screenRecording.didStart(.started(isMicrophoneOn: false), access: .denied)
        #expect(prepared && started == .record)
        model.toggleDrawing()
        state.hasStrokes = true
        #expect(model.isBarMini && model.shownBarHeight == BarMetrics.miniHeight)
        model.toggleOpen()
        model.toggleChat()
        #expect(model.panel == .card && model.pendingCapture == nil && model.isRecording)
        model.closeCard()
    }
}
#endif
