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
        isOpen.toggle()
    }

    /// Returns the conversation that the mark opens in place of the bar, if there is one.
    private func nextConversationID() -> String? {
        let drawnFrom = drawingConversationID
        drawingConversationID = nil
        if let drawnFrom, state.items.contains(where: { $0.id == drawnFrom }) { return drawnFrom }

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
        if isOpen, panel == nil, !isDrawing { isOpen = false }
    }

    /// Opens a new card, or the one that was put away.
    ///
    /// Again, closes it.
    func toggleChat() {
        guard !voiceNoteTakesTouch() else { return }
        guard anchor != .chat else {
            closePanel()
            return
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
    /// The strokes stay through any panel, until they are sent, discarded or erased.
    func toggleDrawing() {
        guard !voiceNoteTakesTouch() else { return }
        isDrawing.toggle()
        if isDrawing { isOpen = false } else { drawingConversationID = nil }
    }

    /// Starts to draw from a conversation.
    ///
    /// The mark goes back to it.
    func startDrawing(inConversation id: String) {
        guard !voice.isSaving, voice.readyNote == nil, !voice.isRecording else { return }
        closePanel()
        drawingConversationID = id
        isDrawing = true
        isOpen = false
    }

    /// Erases the strokes, and folds the bar.
    func eraseStrokes() {
        clearDrawing()
        isOpen = false
    }

    /// Erases the strokes, and stops drawing.
    func clearDrawing() {
        Canvas.erase()
        isDrawing = false
        drawingConversationID = nil
    }
}
#endif
