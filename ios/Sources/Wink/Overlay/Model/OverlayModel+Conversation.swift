#if os(iOS)
import SwiftUI
import WinkProtocol

/// The conversations: opening one, and writing in it.
extension OverlayModel {
    /// Opens the conversation of a task, in place of what was open.
    ///
    /// A card with a voice note has to be sent or discarded first.
    func openConversation(_ id: String) {
        guard voice.readyNote == nil || conversationID != nil else { return }
        guard !voice.isSaving else {
            // Someone who goes elsewhere does not want the card to be sent any more: it stays, with its note.
            if panel == .card, cardConversationID != id {
                showCardAgain()
                draftID = UUID()
            }
            return
        }
        guard !voice.isRecording else { return }

        let id = Wink.courier.currentID(of: id)
        if parkedDrawingConversationID != id { parkedDrawingConversationID = nil }
        clearCard()
        // Straight to it, as from a conversation to another the panel is the same one.
        panel = .conversation(id)
        markAsSeen(state.openQuestion(in: id))
    }

    /// Remembers that a question was seen, so that the mark no longer opens it by itself.
    func markAsSeen(_ question: ThreadEntry?) {
        if let question { seenQuestionIDs.insert(question.id) }
    }

    /// Goes back to the queue.
    func backToQueue() {
        guard !voice.isTakingNote else { return }
        panel = .queue
        state.refresh()
    }

    /// Follows the tasks that go on under a new identifier: what is open or written for them stays with them.
    ///
    /// - Parameter currentID: Returns the identifier that a task has now.
    func followNewIDs(_ currentID: (String) -> String) {
        for id in replyTexts.keys where currentID(id) != id { replyTexts[currentID(id)] = replyTexts.removeValue(forKey: id) }
        for id in replyNotes.keys where currentID(id) != id { replyNotes[currentID(id)] = replyNotes.removeValue(forKey: id) }
        for id in replyMedia.keys where currentID(id) != id {
            replyMedia[currentID(id)] = replyMedia[id]
            replyMedia[id] = nil
        }
        followDrawingIDs(currentID)
        if let id = drawingConversationID { drawingConversationID = currentID(id) }
        if let id = recordingConversationID { recordingConversationID = currentID(id) }
        if let id = cardConversationID, currentID(id) != id { cardConversationID = currentID(id) }
        if let id = conversationID, currentID(id) != id {
            isFollowing = true
            panel = .conversation(currentID(id))
            isFollowing = false
        }
    }
}

// MARK: - Writing in it

extension OverlayModel {
    /// Sends a reply to the conversation of a task, which stays open.
    ///
    /// It answers the question that the agent waits on, if there is one.
    ///
    /// - Parameters:
    ///   - id: The task.
    ///   - words: The words of an option that was tapped, or nil for what is written in the composer.
    ///   - questionID: The question of the option.
    ///   - option: Which one was tapped.
    ///   - note: The voice note that goes with the words.
    /// - Returns: Whether it was written in the queue.
    @discardableResult
    func sendReply(in id: String, words: String? = nil, answers questionID: String? = nil, option: Int? = nil, note: URL? = nil) -> Bool {
        // An option goes alone: a note that is ready stays in the composer, with what is written there.
        let canGoAlone = words != nil && !voice.isTakingNote
        let isNoteOfThis = note == nil || conversationID == id
        guard Wink.canReply, voice.canSend(note) || canGoAlone, isNoteOfThis else { return false }

        let written = words ?? replyTexts[id] ?? ""
        let reply = written.trimmingCharacters(in: .whitespacesAndNewlines)
        let media = words == nil ? replyMedia[id] : nil
        let files = (media?.files ?? []) + [note].compactMap { $0 }
        guard UserText.accepts(written), !reply.isEmpty || !files.isEmpty, canSendFiles(files) else { return false }

        let replyID = Wink.reply(
            to: id,
            reply,
            attachments: files,
            view: media?.details?.view,
            recording: media?.details?.recording,
            answers: questionID ?? state.openQuestion(in: id)?.id,
            option: option
        )
        guard replyID != nil else { return false }

        if words == nil {
            replyTexts[id] = ""
            replyMedia[id] = nil
            clearDrawing(for: id)
        }
        sentReplyCount += 1
        state.refresh()
        return true
    }

    /// Deletes what the composer of a conversation has, with the strokes.
    func discardReply(_ id: String) {
        guard conversationID == id, !voice.isTakingNote else { return }
        clearDrawing(for: id)
        voice.discardPending()
        replyMedia[id] = nil
        replyTexts[id] = ""
    }
}
#endif
