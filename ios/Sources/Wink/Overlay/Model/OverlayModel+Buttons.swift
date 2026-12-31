#if os(iOS)
import SwiftUI

/// What the mark and the buttons of the bar do.
extension OverlayModel {
    /// Opens the bar, or closes it.
    ///
    /// At rest, the mark goes first to the conversation that «Draw» was used from, or to one whose agent asks something that has not
    /// been seen. While the screen is recorded it always opens the bar, for its drawing tools.
    func toggleOpen() {
        guard !tapEndsDrag, !voiceNoteTakesTouch() else { return }
        let isAtRest = !isRecording && !isOpen && panel == nil
        if isAtRest, let id = nextConversationID() {
            openConversation(id)
            return
        }
        if isOpen, opensBesideBar, !putAwayVisibleCapture() { return }
        isOpen.toggle()
    }

    /// Returns the conversation that the mark opens in place of the bar, if there is one.
    private func nextConversationID() -> String? {
        if returnsToDrawingConversation {
            returnsToDrawingConversation = false
            if let id = drawingConversationID, state.items.contains(where: { $0.id == id }) { return id }
        }
        guard !state.hasStrokes else { return nil }

        let asking = state.asking.first { item in
            guard let question = state.openQuestion(in: item.id) else { return false }
            return !seenQuestionIDs.contains(question.id)
        }
        return asking?.id
    }

    /// Folds the bar when the app is touched.
    ///
    /// The touch is still the app's.
    ///
    /// A panel closes by itself, or stays (``closesOnTapOutside``).
    func appTouched() {
        if panel == .card, cardMedia.hasCapture, closesOnTapOutside, draftPreview == nil, !isCapturing {
            tapOutside()
        } else if isOpen, panel == nil, !isDrawing {
            isOpen = false
        }
    }

    /// Opens a new card, or the one that was put away.
    ///
    /// Again, closes it.
    func toggleChat() {
        guard !state.isHidden, !isSubmittingCard, !isCapturing, pendingCapture == nil, !voiceNoteTakesTouch() else { return }
        guard anchor != .chat else {
            guard putAwayVisibleCapture() else { return }
            closePanel()
            return
        }
        if screenRecording.phase == .idle {
            if let id = conversationID ?? cardConversationID, !canUseDrawing(inConversation: id) { return }
            let thread = drawingConversationID.map { Wink.courier.currentID(of: $0) }
            if let thread, !state.items.contains(where: { $0.id == thread }) { return }
            let media = thread.map { replyMedia[$0] ?? CardMedia() } ?? parkedCard?.media
            let canAdd = thread != nil || parkedCard?.editedItem == nil
            if state.hasStrokes, canAdd, media?.drawingID != Canvas.drawingID {
                guard canAddFile(inConversation: thread) else { return }
                writeAboutDrawing(inConversation: thread)
                return
            }
            stopDrawing()
            if let thread {
                if replyMedia[thread] != nil { compose(nil, inConversation: thread) } else { openConversation(thread) }
                return
            }
        }
        guard let parkedCard else {
            compose(nil)
            return
        }
        keptCard = parkedCard
        self.parkedCard = nil
        giveBackCard()
    }

    /// Opens the queue.
    ///
    /// Again, closes it, or what opened from it.
    func toggleQueue() {
        guard !voiceNoteTakesTouch() else { return }
        let wasOpen = anchor == .queue
        guard putAwayVisibleCapture() else { return }
        closePanel()
        guard !wasOpen else { return }
        panel = .queue
        state.refresh()
    }

    /// Lets a voice note have the touch that was for a button: one that is being recorded stops.
    ///
    /// - Returns: Whether there is a note. While it is saved, and until it is sent or discarded, the buttons do nothing.
    func voiceNoteTakesTouch() -> Bool {
        guard !voice.isSaving, voice.readyNote == nil else { return true }
        guard voice.isRecording else { return false }
        voice.stop {}
        return true
    }
}

// MARK: - Drawing

extension OverlayModel {
    /// Starts to draw, with the bar folded so that the screen is free, or stops.
    ///
    /// Stopping the pencil keeps unfinished strokes. Starting again after a capture opens a fresh canvas.
    func toggleDrawing() {
        guard !isSubmittingCard, !isCapturing, pendingCapture == nil, !voice.isSaving else { return }
        if voice.isRecording {
            voice.stop {}
            return
        }
        if isDrawing {
            stopDrawing()
            return
        }
        let owner = panel == .card ? cardConversationID : conversationID ?? drawingConversationID ?? parkedDrawingConversationID
        guard canUseDrawing(inConversation: owner) else { return }
        if screenRecording.phase == .idle {
            guard putAwayCapture(inConversation: owner), !voiceNoteTakesTouch() else { return }
            // On wide screens folding the bar also closes the card beside it.
            if panel == .card {
                if cardConversationID == nil, !cardMedia.files.isEmpty || !text.isEmpty || editedItem != nil {
                    guard parkedCard == nil else { return }
                    parkCard()
                }
                closePanel()
            }
            drawingConversationID = owner
            parkedDrawingConversationID = nil
        } else if voiceNoteTakesTouch() {
            return
        }
        isDrawing = true
        isOpen = false
    }

    func stopDrawing() {
        isDrawing = false
        returnsToDrawingConversation = false
        if !state.hasStrokes { drawingConversationID = nil }
    }

    /// Starts to draw from a conversation.
    ///
    /// The mark goes back to it.
    func startDrawing(inConversation id: String) {
        guard !isSubmittingCard, !isCapturing, pendingCapture == nil, !voice.isSaving, !voice.isRecording,
            canUseDrawing(inConversation: id), putAwayCapture(inConversation: id), voice.readyNote == nil
        else { return }
        closePanel()
        parkedDrawingConversationID = nil
        drawingConversationID = id
        returnsToDrawingConversation = true
        isDrawing = true
        isOpen = false
    }

    /// The ink on the canvas belongs to the task where it was drawn.
    func canUseDrawing(inConversation id: String?) -> Bool {
        !state.hasStrokes || drawingConversationID == id
    }

    /// Erases the strokes, and folds the bar.
    func eraseStrokes() {
        if let id = conversationID ?? cardConversationID, !canUseDrawing(inConversation: id) { return }
        clearDrawing()
        isOpen = false
    }

    /// Sending or discarding a draft in another conversation leaves this drawing intact.
    func clearDrawing(for id: String?) {
        if canUseDrawing(inConversation: id) { clearDrawing() }
    }

    /// Erases the strokes, and stops drawing.
    func clearDrawing() {
        Canvas.erase()
        state.hasStrokes = false
        parkedDrawingConversationID = nil
        returnsToDrawingConversation = false
        isDrawing = false
        drawingConversationID = nil
    }
}
#endif
