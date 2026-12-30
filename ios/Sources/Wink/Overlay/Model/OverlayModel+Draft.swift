#if os(iOS)
import Foundation

/// The draft of the card, which is there again if the app is closed.
extension OverlayModel {
    /// Saves the card as it is, or deletes the draft when there is nothing to save.
    ///
    /// Only a new card is a draft. The words of one that writes to a conversation go back to the composer of that conversation, and
    /// an instruction that is being changed stays in the queue.
    func saveDraft() {
        guard parkedCard == nil, cardConversationID == nil else { return }
        let hasWords = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasFile = attachment != nil || voice.readyNote != nil
        guard panel == .card, editedItem == nil, hasWords || hasFile else {
            Draft.clear()
            return
        }
        Draft(
            text: text,
            attachment: attachment?.lastPathComponent,
            recording: attachmentDetails?.recording,
            view: attachmentDetails?.view,
            answering: answeredItem?.id,
            note: voice.readyNote?.deletingLastPathComponent().lastPathComponent
        ).save()
    }

    /// Opens the card that the app was closed with.
    func restoreDraft() {
        // The overlay appears again when it moves to another window, and then its card is in memory.
        let hasCard = panel != nil || parkedCard != nil || keptCard != nil || recordingCard != nil
        guard !hasCard, !isRecording, let draft = Draft.load() else { return }

        let file = draft.attachmentFile
        let note = VoiceNote.file(inFolder: draft.note)
        let hasWords = !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        guard hasWords || file != nil || note != nil else {
            Draft.clear()
            return
        }

        let details = draft.view.map { AttachmentDetails(recording: draft.recording, view: $0) }
        compose(file, details: file == nil ? nil : details)
        if let id = draft.answering, let item = Wink.items().first(where: { $0.id == id }) { answeredItem = item }
        text = draft.text
        voice.attach(note)
    }
}
#endif
