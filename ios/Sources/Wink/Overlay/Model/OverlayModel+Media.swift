#if os(iOS)
import Foundation
import WinkSealed

extension OverlayModel {
    /// Check the entire draft before opening a picker or asking for microphone access.
    func canAddFile(inConversation id: String?, movie: Bool = false) -> Bool {
        let card = id == nil ? openCard ?? parkedCard : nil
        if let edit = card?.editedItem {
            guard (edit.instruction.attachments ?? []).filter({ !$0.isVoiceNote }).count > 1 else { return true }
            recordingFailure = .cannotReplaceGroup
            return false
        }
        let media = id.flatMap { replyMedia[$0] } ?? card?.media
        if movie, media?.files.first?.isMovie == true {
            recordingFailure = .alreadyHasMovie
            return false
        }

        let note = id.flatMap { replyNotes[$0] } ?? card?.note
        var files = Set(media?.files ?? [])
        if let note { files.insert(note) }
        // While recording, a capture made for the same draft also has to leave room for the movie.
        let sameRecording = isRecording && (recordingConversationID ?? recordingCard?.conversationID) == (id ?? card?.conversationID)
        if sameRecording, let recordingCard {
            files.formUnion(recordingCard.media.files)
            if let note = recordingCard.note { files.insert(note) }
        }
        return fits(files.count + (sameRecording ? 2 : 1))
    }

    /// Check the final list too, including a note saved after the last capture.
    func canSendFiles(_ files: [URL]) -> Bool {
        fits(files.count)
    }

    private func fits(_ count: Int) -> Bool {
        guard count > Envelope.maxFileCount else { return true }
        recordingFailure = .tooManyAttachments
        return false
    }
}
#endif
