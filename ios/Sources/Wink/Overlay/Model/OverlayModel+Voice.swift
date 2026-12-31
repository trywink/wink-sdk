#if os(iOS)
import SwiftUI

/// The voice notes, in the card and in the conversations.
extension OverlayModel {
    /// Records a voice note, or stops the one that is being recorded and sends it with the words.
    func toggleVoiceNote() {
        guard !voice.isBusy, voiceRequest == nil else { return }
        guard !voice.isRecording else {
            stopAndSendVoiceNote()
            return
        }
        let hasComposer = conversationID != nil || (panel == .card && editedItem == nil)
        guard hasComposer, !voice.hasNote, !state.isHidden, screenRecording.phase == .idle else { return }
        guard canAddFile(inConversation: conversationID), microphoneAccess.isPossible else { return }
        recordingFailure = nil
        // It belongs to the composer that is open. To close it, to hide Wink or to lose the microphone cancels it, even while the user
        // is being asked for permission.
        voiceRequest = Task {
            defer { voiceRequest = nil }
            guard !Task.isCancelled else { return }
            let hasStarted = await voice.start()
            let isWanted = !Task.isCancelled && !state.isHidden && microphoneAccess == .granted
            if hasStarted, !isWanted { voice.cancel() }
        }
    }

    /// Stops the note, and sends it as soon as it is saved.
    ///
    /// If it cannot be sent it stays in its composer. If that one was closed, or this device is no longer paired, it goes nowhere.
    private func stopAndSendVoiceNote() {
        let draftID = draftID
        let conversationID = conversationID
        let isStopping = voice.stop {
            let currentID = Wink.courier.currentID(of:)
            let isSameConversation = conversationID.map(currentID) == self.conversationID.map(currentID)
            guard isSameConversation, !self.state.isPairingRevoked else {
                self.voice.discardPending()
                return
            }
            guard self.draftID == draftID else { return }
            if !self.submitVoiceNote() { self.showCardAgain() }
        }
        // One whose time was up is not sent: it waits to be listened to.
        if isStopping, panel == .card { hideCardWhileSending() }
    }

    /// Sends the note that is ready in a conversation, with the words.
    func sendReadyNote() {
        guard !state.isHidden, !state.isPairingRevoked else { return }
        _ = submitVoiceNote()
    }

    /// Writes in the queue the note that is ready, with what is in the open composer.
    ///
    /// - Returns: Whether it was written.
    func submitVoiceNote() -> Bool {
        voice.submit { note in
            guard let conversationID else { return send(voice: note) }
            return sendReply(in: conversationID, note: note)
        }
    }
}
#endif
