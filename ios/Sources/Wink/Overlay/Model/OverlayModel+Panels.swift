#if os(iOS)
import SwiftUI

/// The open panel: what it comes out of, where it goes, and how it closes.
extension OverlayModel {
    /// What opens over the app.
    ///
    /// Inbox replaces the bar. Other panels can open beside it on iPad and Mac.
    enum Panel: Equatable {
        case card
        case queue
        /// The conversation of a task, by its identifier.
        case conversation(String)
    }

    /// A button of the bar that a panel comes out of.
    ///
    /// It shows selected while the panel is open.
    enum Anchor {
        /// A new instruction.
        case chat
        /// The queue, and what opens from it: a conversation, or an instruction to change.
        case queue
    }

    /// Tells a panel from the next one, as each comes out of its button and goes back into it.
    ///
    /// All the conversations are one: the next task slides in over the last.
    enum PanelIdentity {
        case newCard
        case cardFromQueue
        case queue
        case conversation
    }

    var anchor: Anchor? {
        switch panel {
        case .card?:
            let isNew = editedItem == nil && answeredItem == nil
            return isNew ? .chat : .queue
        case .queue?, .conversation?:
            return .queue
        case nil:
            return nil
        }
    }

    var panelIdentity: PanelIdentity? {
        switch panel {
        case .card?: anchor == .chat ? .newCard : .cardFromQueue
        case .queue?: .queue
        case .conversation?: .conversation
        case nil: nil
        }
    }

    /// The task whose conversation is open.
    var conversationID: String? {
        guard case .conversation(let id)? = panel else { return nil }
        return id
    }
}

// MARK: - When it changes

extension OverlayModel {
    /// Keeps what the last panel had, and makes room for the next.
    func panelChanged(from oldPanel: Panel?) {
        isSubmittingCard = false
        moveVoiceNote(from: oldPanel)

        if recordingFailure != nil { recordingFailure = nil }

        // From a conversation to another, what is being sent still goes where it was going. Anything else ends it.
        if conversationID == nil { draftID = UUID() }

        if panel == nil { HitAreas.panel = nil }
        if oldPanel != panel {
            isCapturing = false
            viewedItem = nil
            draftPreview = nil
        }
        updateHitAreas()

        // A card that waits for a capture or a recording stays on disk.
        let isCardWaiting = parkedCard != nil || keptCard != nil || recordingCard != nil
        if panel != .card, !isCardWaiting { Draft.clear() }

        if panel != nil { isOpen = opensBesideBar }
    }

    /// Keeps the voice note of the conversation that closes, and brings back that of the one that opens.
    private func moveVoiceNote(from oldPanel: Panel?) {
        voiceRequest?.cancel()
        if case .conversation(let id)? = oldPanel, let note = voice.detach() { replyNotes[id] = note }
        voice.discardPending()
        if let conversationID { voice.attach(replyNotes.removeValue(forKey: conversationID)) }
    }

    /// Says which touches are for the overlay.
    func updateHitAreas() {
        HitAreas.isDrawing = isDrawing
        HitAreas.isChoosingZone = isChoosingZone || isCapturing
        HitAreas.isModal = closesOnTapOutside || draftPreview != nil
    }
}

// MARK: - Its place

extension OverlayModel {
    /// The sizes of a panel, in points.
    enum PanelMetrics {
        static let maximumWidth: CGFloat = 440
        static let minimumWidth: CGFloat = 280
        /// Keep room for the conversation title between Back and the task arrows.
        static let conversationWidth: CGFloat = 288
        /// Between a panel and what is next to it: the bar, the keyboard, or the top of the safe area.
        static let gap: CGFloat = 8
        /// Between a panel and the sides of the screen, at least.
        static let margin: CGFloat = 16
        /// Between a panel and the bottom of the safe area.
        static let bottomMargin: CGFloat = 12
    }

    /// Where a panel goes beside the open bar, in points of the overlay.
    struct PanelPlace: Equatable {
        var x: CGFloat
        var width: CGFloat
        /// Where it grows from: the edge that faces the bar, as high as the middle of its button.
        var anchor: CGPoint
        /// The highest that it can go.
        var top: CGFloat
        /// The lowest that it can go, over the keyboard while it is up.
        var bottom: CGFloat
    }

    /// Inbox always has the screen to itself.
    ///
    /// Other panels can share it with a standing bar on iPad and Mac.
    var opensBesideBar: Bool {
        let minimum = conversationID == nil ? PanelMetrics.minimumWidth : PanelMetrics.conversationWidth
        return panel != .queue && Platform.isWide && wholeBarRoom >= BarMetrics.compactHeight && widthBesideBar >= minimum
    }

    /// Returns where the panel of a button goes: towards the middle of the screen, as high as its button is.
    func panelPlace(for anchor: Anchor) -> PanelPlace {
        let mark = shownMark
        let width = min(PanelMetrics.maximumWidth, max(PanelMetrics.minimumWidth, widthBesideBar))
        let reach = BarMetrics.width / 2 + PanelMetrics.gap
        let edge = isOnRight ? mark.x - reach : mark.x + reach

        // While it is dragged it follows the bar, and stays on the screen.
        let leftmost = max(PanelMetrics.margin, insets.left)
        let rightmost = max(leftmost, stage.width - max(PanelMetrics.margin, insets.right) - width)
        let x = isOnRight ? edge - width : edge

        let distance = anchor == .queue ? BarMetrics.distanceToQueue : BarMetrics.distanceToChat
        var bottom = stage.height - insets.bottom - PanelMetrics.bottomMargin
        if let keyboardTop { bottom = min(bottom, keyboardTop - PanelMetrics.gap) }

        return PanelPlace(
            x: min(max(x, leftmost), rightmost),
            width: width,
            anchor: CGPoint(x: edge, y: growsUp ? mark.y - distance : mark.y + distance),
            top: insets.top + PanelMetrics.gap,
            bottom: bottom
        )
    }

    /// The width between the open bar and the side of the screen that it faces.
    private var widthBesideBar: CGFloat {
        // From where the mark settles, so that a drag through the middle changes nothing.
        let mark = snapped(markPosition).x
        let reach = BarMetrics.width / 2 + PanelMetrics.gap
        let isOnRight = mark > stage.width / 2
        return isOnRight
            ? mark - reach - max(PanelMetrics.margin, insets.left)
            : stage.width - max(PanelMetrics.margin, insets.right) - (mark + reach)
    }

    /// The margins of a panel that is not beside the bar, from the edges of the screen.
    var panelInsets: EdgeInsets {
        let overKeyboard = keyboardTop.map { stage.height - $0 + PanelMetrics.gap } ?? 0
        return EdgeInsets(
            top: insets.top + PanelMetrics.gap,
            leading: max(PanelMetrics.margin, insets.left),
            bottom: max(insets.bottom + PanelMetrics.bottomMargin, overKeyboard),
            trailing: max(PanelMetrics.margin, insets.right)
        )
    }
}

// MARK: - Closing it

extension OverlayModel {
    func closePanel() {
        // The mark and Inbox can also close a card on a wide screen.
        let canPark = parkedCard == nil && keptCard == nil && (recordingCard == nil || isRecording)
        let hasDraft = attachment != nil || (isRecording && !text.isEmpty)
        if panel == .card, editedItem == nil, cardConversationID == nil, canPark, hasDraft { parkCard() }
        clearCard()
        panel = nil
    }

    /// Closes the panel, and folds the bar into the mark.
    func fold() {
        closePanel()
        isOpen = false
    }

    /// Whether the panel has the whole screen, and a tap outside closes it.
    ///
    /// Captures can be put away on a narrow phone or beside the bar on a tablet and Mac.
    var closesOnTapOutside: Bool {
        switch panel {
        case .queue?, .conversation?:
            return true
        case .card?:
            guard !isSubmittingCard, editedItem == nil, screenRecording.phase == .idle else { return false }
            return cardMedia.hasCapture || (!isDrawing && cardConversationID == nil && !opensBesideBar)
        case nil:
            return false
        }
    }

    /// Closes the panel, or only stops the voice note that is being recorded.
    ///
    /// Captures go to local drafts. Other new cards wait for «Chat».
    func tapOutside() {
        guard !voice.isSaving else { return }
        guard !voice.isRecording else {
            voice.stop {}
            return
        }
        if panel == .card {
            guard !isRecording, !isSubmittingCard, !isDrawing || cardMedia.hasCapture else { return }
            if cardMedia.hasCapture {
                guard putAwayVisibleCapture() else { return }
            } else {
                parkCard()
            }
        }
        fold()
    }

    /// Closes the panel at the escape gesture of VoiceOver.
    ///
    /// A new card is put away instead, as after a tap outside.
    func escape() {
        guard !voice.isSaving else { return }
        guard !voice.isRecording else {
            voice.stop {}
            return
        }
        guard panel == .card else {
            fold()
            return
        }
        if editedItem == nil, cardMedia.hasCapture {
            guard putAwayVisibleCapture() else { return }
        } else if editedItem == nil, cardConversationID == nil, !isRecording {
            parkCard()
        } else {
            closeCard()
            return
        }
        fold()
    }
}
#endif
