#if os(iOS)
import ReplayKit
import SwiftUI

/// What comes from outside while something is being done.
extension OverlayModel {
    /// Ends what was going on when the user hides the overlay.
    ///
    /// A voice note stays in its composer.
    func putAway() {
        viewedItem = nil
        draftPreview = nil
        if voice.isRecording { voice.stop {} }
        if isRecording { stopRecording() }
        cancelPreparation()
    }

    /// Ends what was about to start: a voice note, a capture or a movie.
    func cancelPreparation() {
        voiceRequest?.cancel()
        guard !isCapturing, !isChoosingZone else {
            cancelZone()
            return
        }
        if screenRecording.phase == .starting || screenRecording.phase == .cancelled {
            RPScreenRecorder.shared().isMicrophoneEnabled = false
        }
        screenRecording.cancel()
    }

    /// Finds out what happened to a movie or to a voice note while the app was not active, as its timers may have stopped.
    func resumeRecordings() {
        refreshMicrophone()
        voice.finishIfDue()
        if let countdown = screenRecording.countdown { recordingTick(screenRecording.id, at: .now, countdown: countdown) }
    }

    /// Deletes everything that is not sent, as this device was paired with another channel.
    ///
    /// A movie under way ends as a new task.
    func leaveChannel() {
        pendingCapture?.cancel()
        pendingCapture = nil
        voice.discardPending()
        fold()
        parkedCard = nil
        keptCard = nil
        Draft.clear()
        recordingCard = nil
        recordingConversationID = nil
        clearDrawing()
        parkedDrawingConversationID = nil
        StoredDrawing.clear()
        savedDrawings = []
        viewedItem = nil
        draftPreview = nil
        replyNotes.values.forEach(VoiceNote.discard)
        replyNotes = [:]
        replyMedia = [:]
        replyTexts = [:]
        seenQuestionIDs = []
    }
}
#endif
