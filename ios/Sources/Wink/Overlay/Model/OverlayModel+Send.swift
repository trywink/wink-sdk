#if os(iOS)
import SwiftUI

/// Sending the card.
extension OverlayModel {
    var canSubmitCard: Bool { cardConversationID == nil ? Wink.canSend : Wink.canReply }

    /// Whether the card has something to send: words, or a file, which needs none.
    var hasSomethingToSend: Bool {
        let hasWords = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasFile = shownAttachment != nil || voice.readyNote != nil
        return UserText.accepts(text) && (hasWords || hasFile)
    }

    /// Folds the overlay at once, and then writes the card in the queue.
    ///
    /// The card comes back as it was if it could not be written.
    func submitCard() {
        guard !isSubmittingCard, panel == .card, canSubmitCard, hasSomethingToSend, !voice.isTakingNote else { return }
        let draftID = draftID
        let note = voice.readyNote
        hideCardWhileSending()
        Task {
            await Task.yield()
            guard isSubmittingCard, self.draftID == draftID else { return }
            let isSameNote = voice.readyNote == note
            let isSent = isSameNote && (note == nil ? send() : submitVoiceNote())
            if !isSent { showCardAgain() }
        }
    }

    /// Writes the card in the queue, and folds the overlay.
    ///
    /// - Parameter note: The voice note that goes with it, which has to be the one that is ready.
    /// - Returns: Whether it was written. Otherwise the card stays as it is.
    @discardableResult
    func send(voice note: URL? = nil) -> Bool {
        guard canSubmitCard, panel == .card, UserText.accepts(text), voice.canSend(note) else { return false }
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let destination = cardConversationID
        guard writeCard(words, note: note) else { return false }
        finishSending(inConversation: destination)
        state.refresh()
        return true
    }

    /// Ends whatever was being done, as something was sent: the strokes go, and the overlay folds into the mark.
    func finishSending(inConversation id: String? = nil) {
        cardMedia = CardMedia()
        if isRecording { text = "" }
        clearDrawing(for: id)
        fold()
    }
}

// MARK: - What it is

extension OverlayModel {
    /// Writes the card as what it is: a change to an instruction, a reply in a conversation, or a new task.
    private func writeCard(_ words: String, note: URL?) -> Bool {
        if let editedItem { return writeChange(to: editedItem, words) }
        let files = cardMedia.files + [note].compactMap { $0 }
        guard canSendFiles(files) else { return false }
        if let cardConversationID { return writeReply(in: cardConversationID, words, files: files) }

        let taskID = Wink.task(
            words,
            attachments: files,
            view: attachmentDetails?.view,
            recording: attachmentDetails?.recording,
            inReplyTo: answeredItem?.id
        )
        return taskID != nil
    }

    /// Changes an instruction in its place, with its file if there is a new one.
    ///
    /// When the agent already has it, what goes is a correction.
    private func writeChange(to item: QueueItem, _ words: String) -> Bool {
        let newFile = attachment.map {
            Wink.Replacement(file: $0, view: attachmentDetails?.view, recording: attachmentDetails?.recording)
        }
        if Wink.rewrite(item.id, text: words, replacing: newFile) { return true }

        let correctionID = Wink.send(
            text: words,
            attachments: attachment.map { [$0] } ?? [],
            kind: .correction,
            refersTo: item.id,
            view: attachmentDetails?.view,
            recording: attachmentDetails?.recording
        )
        return correctionID != nil
    }

    private func writeReply(in id: String, _ words: String, files: [URL]) -> Bool {
        let replyID = Wink.reply(
            to: id,
            words,
            attachments: files,
            view: attachmentDetails?.view,
            recording: attachmentDetails?.recording,
            answers: state.openQuestion(in: id)?.id
        )
        guard replyID != nil else { return false }

        // Nothing is left for the composer of the conversation.
        replyTexts[id] = ""
        cardConversationID = nil
        return true
    }
}

// MARK: - While it is sent

extension OverlayModel {
    /// Folds what is seen of the card.
    ///
    /// Its words and its files stay until the queue has its copy.
    func hideCardWhileSending() {
        isSubmittingCard = true
        isOpen = false
        HitAreas.panel = nil
        updateHitAreas()
    }

    /// Shows again a card that could not be sent.
    func showCardAgain() {
        guard isSubmittingCard else { return }
        isSubmittingCard = false
        isOpen = opensBesideBar
        updateHitAreas()
    }
}
#endif
