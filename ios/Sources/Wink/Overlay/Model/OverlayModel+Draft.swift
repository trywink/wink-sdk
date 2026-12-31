#if os(iOS)
import Foundation

/// The draft of the card, which is there again if the app is closed.
extension OverlayModel {
    /// Saves the card as it is, or deletes the draft when there is nothing to save.
    ///
    /// Only a new card is a draft. The words of one that writes to a conversation go back to the composer of that conversation, and
    /// an instruction that is being changed stays in the queue.
    func saveDraft() {
        // Clearing the visible fields during capture must not clear the waiting draft on disk.
        guard parkedCard == nil, keptCard == nil, cardConversationID == nil else { return }
        let hasWords = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasFile = attachment != nil || voice.readyNote != nil
        guard let card = openCard, editedItem == nil, hasWords || hasFile else {
            if recordingCard == nil { Draft.clear() }
            return
        }
        guard recordingCard == nil || belongsToRecording(card) else { return }
        let draft = card.including(recordingCard)
        let media = draft.media
        Draft(
            text: draft.text,
            attachment: media.files.first?.lastPathComponent,
            recording: media.details?.recording,
            view: media.details?.view,
            answering: draft.answeredItem?.id,
            note: draft.note?.deletingLastPathComponent().lastPathComponent,
            additionalAttachments: media.files.count > 1 ? media.files.dropFirst().map(\.lastPathComponent) : nil
        ).save()
    }

    /// Opens the card that the app was closed with.
    func restoreDraft() {
        // The overlay appears again when it moves to another window, and then its card is in memory.
        let hasCard = panel != nil || parkedCard != nil || keptCard != nil || recordingCard != nil
        guard !hasCard, !isRecording, let draft = Draft.load() else { return }

        let file = draft.attachmentFile
        let files = [file].compactMap { $0 } + draft.additionalAttachmentFiles
        let note = VoiceNote.file(inFolder: draft.note)
        let hasWords = !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        guard hasWords || !files.isEmpty || note != nil else {
            Draft.clear()
            return
        }

        let details = draft.view.map { AttachmentDetails(recording: draft.recording, view: $0) }
        let media = CardMedia(files: files, details: file == nil ? nil : details)
        let answer = draft.answering.flatMap { id in Wink.items().first(where: { $0.id == id }) }
        keptCard = SavedCard(text: draft.text, answeredItem: answer, media: media, note: note)
        giveBackCard()
    }
}
#endif
