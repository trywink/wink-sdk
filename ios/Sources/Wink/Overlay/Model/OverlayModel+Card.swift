#if os(iOS)
import SwiftUI

/// The card: opening it, closing it, and putting it away for a while.
extension OverlayModel {
    /// The card on the screen, to be saved.
    var openCard: SavedCard? {
        guard panel == .card else { return nil }
        return SavedCard(
            text: text,
            editedItem: editedItem,
            answeredItem: answeredItem,
            conversationID: cardConversationID,
            media: cardMedia,
            note: voice.readyNote
        )
    }

    /// Opens the card, with the words of the one that waited (``keptCard``) if there is one.
    ///
    /// - Parameters:
    ///   - file: The new capture or recording, if there is one.
    ///   - details: What the agent is told of it.
    ///   - conversationID: The task whose conversation it was made from. The card writes to it, with the words of its composer.
    func compose(_ file: URL?, details: AttachmentDetails? = nil, inConversation conversationID: String? = nil) {
        let id = (conversationID ?? keptCard?.conversationID).map { Wink.courier.currentID(of: $0) }
        parkedDrawingConversationID = nil
        var media = keptCard?.media ?? id.flatMap { replyMedia[$0] } ?? CardMedia()
        if let file {
            if keptCard?.editedItem != nil { media = CardMedia() }
            media.add(file, details: details, drawing: state.hasStrokes ? Canvas.drawingID : nil)
        }
        cardMedia = media
        if let id { replyMedia[id] = nil }
        editedItem = keptCard?.editedItem
        answeredItem = keptCard?.answeredItem
        cardConversationID = id
        let replyText = cardConversationID.flatMap { replyTexts[$0] }
        text = keptCard?.text ?? replyText ?? ""
        panel = .card
        voice.attach(keptCard?.note ?? id.flatMap { replyNotes.removeValue(forKey: $0) })
        keptCard = nil
        saveDraft()
    }

    /// Opens the card on an instruction of the queue, to change its words.
    ///
    /// Its capture or recording shows, and stays as it is.
    func edit(_ item: QueueItem) {
        cardMedia = CardMedia()
        answeredItem = nil
        cardConversationID = nil
        editedItem = item
        text = item.instruction.text
        panel = .card
    }

    /// Opens the card that waited, as it was.
    func giveBackCard() {
        guard keptCard != nil else { return }
        compose(nil)
    }

    /// Puts the card away as it is, until «Chat» opens it again.
    func parkCard() {
        parkedCard = openCard
        // The note is of the saved card now: to close this one must not delete it.
        _ = voice.detach()
    }
}

// MARK: - Closing it

extension OverlayModel {
    /// Closes the card at its ✕.
    ///
    /// Closing a capture discards its draft but leaves the ink on the canvas. A recording note only stops.
    func closeCard() {
        guard panel == .card else { return }
        guard !voice.isTakingNote else {
            tapOutside()
            return
        }
        if editedItem == nil, cardMedia.hasCapture {
            let resumeDrawing =
                cardMedia.drawingID != nil && state.hasStrokes
                && drawingConversationID == cardConversationID && screenRecording.phase == .idle
            cardMedia = CardMedia()
            voice.discardPending()
            text = ""
            if resumeDrawing {
                closePanel()
                returnsToDrawingConversation = drawingConversationID != nil
                isDrawing = true
                isOpen = false
                return
            }
        } else if cardConversationID == nil, editedItem == nil, voice.readyNote != nil {
            parkCard()
        }
        leaveCard()
    }

    /// Closes the card and deletes what it has, with the strokes.
    func discardCard() {
        guard panel == .card, editedItem == nil, !voice.isTakingNote else { return }
        clearDrawing(for: cardConversationID)
        cardMedia = CardMedia()
        voice.discardPending()
        text = ""
        leaveCard()
    }

    /// Closes the card, and goes back to the conversation that it writes to.
    private func leaveCard() {
        let conversationID = cardConversationID
        closePanel()
        if let conversationID { openConversation(conversationID) }
    }

    /// Empties the card.
    ///
    /// One that writes to a conversation leaves its words and its voice note in the composer of that conversation.
    func clearCard() {
        if voice.isRecording { voice.cancel() }
        if panel == .card, let cardConversationID {
            replyTexts[cardConversationID] = text
            if !cardMedia.files.isEmpty { replyMedia[cardConversationID] = cardMedia }
            if let note = voice.detach() { replyNotes[cardConversationID] = note }
        }
        cardConversationID = nil
        cardMedia = CardMedia()
        editedItem = nil
        answeredItem = nil
        text = ""
    }
}

// MARK: - Its files

extension OverlayModel {
    /// The card shows the files it is about to send, or those of the instruction it changes.
    var shownAttachments: [URL] {
        guard let editedItem else { return cardMedia.files }
        let currentID = Wink.courier.currentID(of: editedItem.id)
        let current = state.items.first(where: { $0.id == currentID }) ?? editedItem
        let existing = AttachmentViewer.files(of: current)
        guard !cardMedia.files.isEmpty else { return existing }
        // A replacement keeps the queued voice notes alongside the new capture.
        return cardMedia.files + existing.filter { AttachmentViewer.Kind($0) == .audio }
    }

    var shownAttachment: URL? { shownAttachments.first }

    /// The viewer can open each file behind the thumbnail.
    var previewFiles: [URL] {
        if let conversationID { return replyMedia[conversationID]?.files ?? [] }
        return shownAttachments
    }

    func releaseMedia(_ media: CardMedia) {
        for file in media.files { releaseDraftFile(file) }
    }

    /// Deletes the files of a card that is no longer saved.
    func release(_ card: SavedCard?) {
        if let card { releaseMedia(card.media) }
        releaseNote(card?.note)
    }

    /// Deletes a capture or a recording, unless a card still has it.
    ///
    /// While one takes the place of another, the last stays until the card is sent or discarded.
    func releaseDraftFile(_ file: URL?) {
        guard let file, !cardMedia.files.contains(file) else { return }
        let saved = [parkedCard, keptCard, recordingCard]
        guard !saved.contains(where: { $0?.media.files.contains(file) == true }),
            !replyMedia.values.contains(where: { $0.files.contains(file) }),
            !savedDrawings.contains(where: { $0.card.media.files.contains(file) })
        else { return }
        RecordingFile.discardDraft(file, in: Wink.folder)
    }

    private func releaseNote(_ note: URL?) {
        let notesInUse = [voice.readyNote, parkedCard?.note, keptCard?.note, recordingCard?.note]
        guard let note, !notesInUse.contains(note), !replyNotes.values.contains(note),
            !savedDrawings.contains(where: { $0.card.note == note })
        else { return }
        VoiceNote.discard(note)
    }
}
#endif
