#if os(iOS)
import Foundation

extension CardMedia {
    var hasCapture: Bool { files.contains { $0.pathExtension.lowercased() == "png" } }
}

extension OverlayModel {
    /// The current draft for one destination.
    ///
    /// A reply can be on its card or back in its conversation.
    private func pendingCard(inConversation id: String?) -> SavedCard? {
        if let card = openCard, card.conversationID == id { return card }
        guard let id else { return parkedCard }
        let note = conversationID == id ? voice.readyNote : replyNotes[id]
        let media = replyMedia[id] ?? CardMedia()
        let words = replyTexts[id] ?? ""
        guard !words.isEmpty || !media.files.isEmpty || note != nil else { return nil }
        return SavedCard(text: words, conversationID: id, media: media, note: note)
    }

    /// Only user actions that put a card away create a local draft.
    ///
    /// Capturing and recording keep their own card.
    func putAwayVisibleCapture() -> Bool {
        guard panel == .card else { return true }
        return putAwayCapture(inConversation: cardConversationID)
    }

    /// Keep the whole card together.
    ///
    /// A fresh drawing starts only after the previous one is safely on disk.
    func putAwayCapture(inConversation id: String?) -> Bool {
        guard screenRecording.phase == .idle, let card = pendingCard(inConversation: id),
            card.editedItem == nil, card.media.hasCapture
        else { return true }
        let next = [StoredDrawing(card: card)] + savedDrawings
        guard writeDrawings(next) else { return false }
        savedDrawings = next
        removePendingCard(inConversation: id)
        clearDrawing(for: id)
        parkedDrawingConversationID = id
        return true
    }

    /// Take the card out of the list and save any draft it will replace in the same write.
    func resumeDrawing(_ id: UUID) {
        guard !isSubmittingCard, !isCapturing, pendingCapture == nil, screenRecording.phase == .idle,
            !voice.isRecording, !voice.isSaving, voiceRequest == nil, editedItem == nil, keptCard == nil,
            let stored = savedDrawings.first(where: { $0.id == id })
        else { return }
        guard !state.hasStrokes, !state.isStroking else {
            recordingFailure = .drawingInProgress
            return
        }
        let destination = stored.card.conversationID.map { Wink.courier.currentID(of: $0) }
        var previous: [SavedCard] = []
        // The resumed reply needs the on-disk active card slot, even if a global card was parked.
        if destination != nil, let parkedCard {
            guard parkedCard.editedItem == nil else { return }
            previous.append(parkedCard)
        }
        if let current = openCard, current.conversationID != destination {
            previous.append(current)
        }
        if let waiting = pendingCard(inConversation: destination) { previous.append(waiting) }
        let toKeep = previous.filter { !$0.text.isEmpty || !$0.media.files.isEmpty || $0.note != nil }
        let next = toKeep.map { StoredDrawing(card: $0) } + savedDrawings.filter { $0.id != id }
        guard writeDrawings(next) else { return }
        keptCard = stored.card
        savedDrawings = next
        for card in previous { removePendingCard(inConversation: card.conversationID) }
        stopDrawing()
        parkedDrawingConversationID = nil
        giveBackCard()
    }

    /// Release only the live references after the new list has been written.
    private func removePendingCard(inConversation id: String?) {
        if panel == .card, cardConversationID == id {
            _ = voice.detach()
            cardMedia = CardMedia()
            text = ""
            answeredItem = nil
        }
        if let id {
            if conversationID == id { _ = voice.detach() }
            replyMedia[id] = nil
            replyTexts[id] = ""
            replyNotes[id] = nil
        } else {
            parkedCard = nil
            Draft.clear()
        }
    }

    private func writeDrawings(_ drawings: [StoredDrawing]) -> Bool {
        do {
            try StoredDrawing.save(drawings)
            return true
        } catch {
            recordingFailure = .cannotSaveDraft
            return false
        }
    }

    /// A rewritten task keeps the replies that were put away for it.
    func followDrawingIDs(_ currentID: (String) -> String) {
        if let id = parkedDrawingConversationID { parkedDrawingConversationID = currentID(id) }
        var changed = false
        let updated = savedDrawings.map { entry in
            var card = entry.card
            guard let id = card.conversationID, currentID(id) != id else { return entry }
            card.conversationID = currentID(id)
            changed = true
            return StoredDrawing(id: entry.id, card: card)
        }
        if changed, writeDrawings(updated) { savedDrawings = updated }
    }
}
#endif
