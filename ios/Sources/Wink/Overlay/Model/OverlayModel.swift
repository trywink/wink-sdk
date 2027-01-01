#if os(iOS)
import Combine
import SwiftUI
import UIKit

/// What the overlay is doing, and what it does: the bar, the open panel, the card being written, the recording.
///
/// The views read it and call it. What it does is in its extensions, one for each concern.
@MainActor
final class OverlayModel: ObservableObject {
    let state: OverlayState
    let voice = VoiceRecorder()
    private var subscriptions = Set<AnyCancellable>()

    // MARK: The bar

    /// The bar is open.
    ///
    /// Otherwise only the mark shows.
    ///
    /// A panel beside the bar closes when the bar folds.
    @Published var isOpen = false {
        didSet {
            guard !isOpen, panel != nil, opensBesideBar, !isSubmittingCard else { return }
            closePanel()
        }
    }
    /// Where the mark is, in points of the overlay, or nil until it is moved from its first place.
    @Published var position: CGPoint?
    /// The size of the overlay.
    ///
    /// When it changes, the mark stays on its side, and inside.
    @Published var stage: CGSize = .zero {
        didSet {
            guard stage != oldValue, let position else { return }
            let wasOnRight = position.x > oldValue.width / 2
            self.position = snapped(CGPoint(x: wasOnRight ? stage.width : 0, y: position.y))
        }
    }

    private var stageScene: String?
    private var stageIsLandscape = false

    /// A window can resize without rotating, or keep its size when its scene rotates.
    func observeScene() {
        guard let scene = Wink.window?.windowScene else { return }
        updateOrientation(scene: scene.session.persistentIdentifier, orientation: scene.effectiveGeometry.interfaceOrientation)
    }

    func updateOrientation(scene: String, orientation: UIInterfaceOrientation) {
        guard orientation.isPortrait || orientation.isLandscape else { return }
        let rotated = stageScene == scene && stageIsLandscape != orientation.isLandscape
        stageScene = scene
        stageIsLandscape = orientation.isLandscape
        if rotated, state.hasStrokes || state.isStroking { eraseStrokes() }
    }

    /// The top of the keyboard while it is up, in points of the overlay.
    @Published var keyboardTop: CGFloat?
    /// The overlay is being dragged.
    ///
    /// What hangs from the mark steps aside until it settles.
    @Published var isDragging = false
    /// Where the mark was when the finger began to drag it.
    var dragStart: CGPoint?
    /// A drag has just ended, and the tap that it ends with must not open or close anything.
    var hasJustDragged = false

    // MARK: The panel

    /// What is open over the app, one thing at a time.
    @Published var panel: Panel? {
        didSet {
            if !isFollowing { panelChanged(from: oldValue) }
        }
    }
    /// The open conversation goes on under a new identifier of its task, so nothing of it closes.
    var isFollowing = false
    /// The task whose files are seen, over everything else.
    @Published var viewedItem: QueueItem?
    /// A file that is not sent yet and is seen, over everything else.
    @Published var draftPreview: URL? {
        didSet { updateHitAreas() }
    }

    // MARK: The card

    @Published var text = "" {
        didSet { saveDraft() }
    }
    /// The visual files on the card, in the order in which they will be sent.
    @Published var cardMedia = CardMedia() {
        didSet { releaseMedia(oldValue) }
    }
    var attachment: URL? { cardMedia.files.first }
    var attachmentDetails: AttachmentDetails? { cardMedia.details }
    /// The instruction that the card changes.
    @Published var editedItem: QueueItem?
    /// The task whose reply the card answers.
    @Published var answeredItem: QueueItem?
    /// The task whose conversation the card writes to, for a capture or a recording made from it.
    ///
    /// Without one, what is sent is a new task.
    @Published var cardConversationID: String?
    /// The card was sent, and the queue does not have its copy yet.
    ///
    /// Only what is seen of it is folded: its words and its files stay here until then.
    @Published var isSubmittingCard = false
    /// What is being written, so that a send which comes late does not take the next thing.
    ///
    /// It is the same one from a conversation to another.
    var draftID = UUID()
    /// The card that a tap outside put away, until «Chat» opens it again.
    var parkedCard: SavedCard? {
        didSet { release(oldValue) }
    }
    /// The card that ``compose(_:details:inConversation:)`` brings back.
    var keptCard: SavedCard? {
        didSet { release(oldValue) }
    }
    /// The card that waits for a recording, whatever is captured or written meanwhile.
    var recordingCard: SavedCard? {
        didSet { release(oldValue) }
    }

    // MARK: The conversations

    /// What is written in the composer of each conversation, by task.
    ///
    /// It stays there while the conversation is closed, and goes with a capture or a recording made from it. A letter does not change
    /// the model, which would draw the conversation again: only the composer watches ``replies``.
    var replyTexts: [String: String] {
        get { replies.texts }
        set { replies.texts = newValue }
    }
    let replies = Replies()
    /// The voice note that is ready in the composer of each conversation, by task.
    var replyNotes: [String: URL] = [:]
    /// Captures returned by a closed card belong only to its conversation.
    @Published var replyMedia: [String: CardMedia] = [:] {
        didSet {
            for media in oldValue.values { releaseMedia(media) }
        }
    }
    /// The questions that were seen in their conversation.
    ///
    /// The mark opens only the others by itself.
    var seenQuestionIDs: Set<String> = []
    /// How many replies were sent.
    ///
    /// The conversation goes to its end after each.
    @Published var sentReplyCount = 0
    /// How many tasks to go further in the open conversation, or back, as a key asks.
    let steps = PassthroughSubject<Int, Never>()

    // MARK: Drawing

    @Published var isDrawing = false {
        didSet { updateHitAreas() }
    }
    /// These drafts stay on the device until opened and explicitly sent or discarded.
    @Published var savedDrawings = StoredDrawing.loadAll() {
        didSet {
            let remaining = Set(savedDrawings.map(\.id))
            for entry in oldValue where !remaining.contains(entry.id) { release(entry.card) }
        }
    }
    /// Where another drawing starts after putting away a reply and clearing the canvas.
    var parkedDrawingConversationID: String?
    /// The destination of the ink survives leaving Draw and returning to the thread.
    var drawingConversationID: String?
    /// The mark goes back to the conversation once.
    var returnsToDrawingConversation = false

    // MARK: Captures

    /// The user is choosing what to capture.
    ///
    /// What was open waits behind, untouched.
    @Published var isCapturing = false {
        didSet { updateHitAreas() }
    }
    /// What the finger has marked so far, for a capture or for a recording.
    @Published var markedZone: CGRect?
    /// The conversation that the capture is for.
    var captureConversationID: String?
    var pendingCapture: Task<Void, Never>?

    // MARK: Recordings

    @Published var screenRecording = ScreenRecording() {
        didSet {
            updateHitAreas()
            if oldValue.phase != screenRecording.phase { recordingPhaseChanged() }
        }
    }
    @Published var recordingFailure: RecordingFile.Failure? {
        didSet {
            if recordingFailure == nil, panel == nil { HitAreas.panel = nil }
        }
    }
    /// The conversation that the movie is for.
    var recordingConversationID: String?
    /// What counts the time of the movie.
    var recordingTimer: Task<Void, Never>?
    /// The file where the system is saving the movie.
    var pendingMovie: URL?
    var recorderObservations: [NSKeyValueObservation] = []
    var inputMonitor = ScreenRecording.InputMonitor()
    /// The voice note that is about to start.
    ///
    /// The user can still be answering whether it may.
    var voiceRequest: Task<Void, Never>?

    init(state: OverlayState) {
        self.state = state
        followState()
        followVoice()
        followKeyboard()
        HitAreas.onAppTouch = { [weak self] in self?.appTouched() }
        #if targetEnvironment(macCatalyst)
        Keyboard.onKey = { [weak self] key in self?.press(key) ?? false }
        #endif
    }
}

// MARK: - What it follows

extension OverlayModel {
    private func followState() {
        // Each loss counts, even one that comes back before the views are drawn again.
        ScreenRecording.Support.changes(handles: state.$handles, isRevoked: state.$isPairingRevoked)
            .sink { [weak self] support in self?.refreshMicrophone(support: support) }
            .store(in: &subscriptions)

        state.$isHidden
            .removeDuplicates()
            .dropFirst()
            .sink { [weak self] isHidden in
                if isHidden { self?.putAway() }
            }
            .store(in: &subscriptions)

        // This is told before the queue is drawn again.
        state.$items
            .dropFirst()
            .sink { [weak self] _ in self?.followNewIDs { Wink.courier.currentID(of: $0) } }
            .store(in: &subscriptions)

        state.channelLeft
            .sink { [weak self] in self?.leaveChannel() }
            .store(in: &subscriptions)
    }

    private func followVoice() {
        voice.onSaveFailure = { [weak self] failure in
            self?.showCardAgain()
            self?.recordingFailure = failure
        }
        voice.onReadyNoteChange = { [weak self] in self?.saveDraft() }
    }

    private func followKeyboard() {
        for event in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            NotificationCenter.default.addObserver(forName: event, object: nil, queue: .main) { [weak self] notification in
                let isHiding = event == UIResponder.keyboardWillHideNotification
                let frame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect

                // It can be told while a view is drawn, as when the card goes with the focus: it is published after that.
                Task { @MainActor in self?.keyboardTop = Wink.keyboardTop(isHiding ? nil : frame) }
            }
        }
    }
}
#endif
