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
            attachment: attachment,
            attachmentDetails: attachmentDetails,
            note: voice.readyNote
        )
    }

    /// Opens the card, with the words of the one that waited (``keptCard``) if there is one.
    ///
    /// - Parameters:
    ///   - file: The capture or the recording that goes with the words, in place of the one that the card had.
    ///   - details: What the agent is told of it.
    ///   - conversationID: The task whose conversation it was made from. The card writes to it, with the words of its composer.
    func compose(_ file: URL?, details: AttachmentDetails? = nil, inConversation conversationID: String? = nil) {
        attachment = file
        attachmentDetails = details
        editedItem = keptCard?.editedItem
        answeredItem = keptCard?.answeredItem
        cardConversationID = (conversationID ?? keptCard?.conversationID).map { Wink.courier.currentID(of: $0) }
        let replyText = cardConversationID.flatMap { replyTexts[$0] }
        text = keptCard?.text ?? replyText ?? ""
        panel = .card
        voice.attach(keptCard?.note)
        keptCard = nil
        saveDraft()
    }

    /// Opens the card on an instruction of the queue, to change its words.
    ///
    /// Its capture or recording shows, and stays as it is.
    func edit(_ item: QueueItem) {
        attachment = nil
        attachmentDetails = nil
        answeredItem = nil
        cardConversationID = nil
        editedItem = item
        text = item.instruction.text
        panel = .card
    }

    /// Opens the card that waited, as it was.
    func giveBackCard() {
        guard let keptCard else { return }
        compose(keptCard.attachment, details: keptCard.attachmentDetails)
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
    /// A new one with a voice note is put away. While a note is being recorded, it only stops it.
    func closeCard() {
        guard panel == .card else { return }
        guard !voice.isTakingNote else {
            tapOutside()
            return
        }
        if cardConversationID == nil, voice.readyNote != nil { parkCard() }
        leaveCard()
    }

    /// Closes the card and deletes what it has, with the strokes.
    func discardCard() {
        guard panel == .card, editedItem == nil, !voice.isTakingNote else { return }
        clearDrawing()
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
            if let note = voice.detach() { replyNotes[cardConversationID] = note }
        }
        cardConversationID = nil
        attachment = nil
        attachmentDetails = nil
        editedItem = nil
        answeredItem = nil
        text = ""
    }
}

// MARK: - Its files

extension OverlayModel {
    /// The file that the card shows: its own, or that of the instruction it changes.
    var shownAttachment: URL? {
        if let attachment { return attachment }
        guard let editedItem, let name = editedItem.instruction.attachments?.first?.name else { return nil }
        let folder = Wink.outbox.appendingPathComponent(Wink.courier.currentID(of: editedItem.id))
        return folder.appendingPathComponent(name)
    }

    /// Deletes the files of a card that is no longer saved.
    func release(_ card: SavedCard?) {
        releaseDraftFile(card?.attachment)
        releaseNote(card?.note)
    }

    /// Deletes a capture or a recording, unless a card still has it.
    ///
    /// While one takes the place of another, the last stays until the card is sent or discarded.
    func releaseDraftFile(_ file: URL?) {
        let filesInUse = [attachment, parkedCard?.attachment, keptCard?.attachment, recordingCard?.attachment]
        guard let file, !filesInUse.contains(file) else { return }
        RecordingFile.discardDraft(file, in: Wink.folder)
    }

    private func releaseNote(_ note: URL?) {
        let notesInUse = [voice.readyNote, parkedCard?.note, keptCard?.note, recordingCard?.note]
        guard let note, !notesInUse.contains(note) else { return }
        VoiceNote.discard(note)
    }
}
#endif
