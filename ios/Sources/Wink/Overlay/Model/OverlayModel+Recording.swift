#if os(iOS)
import SwiftUI

/// Recording the screen: what to record, and what waits meanwhile.
extension OverlayModel {
    /// The user is choosing what to record.
    var isChoosingZone: Bool { screenRecording.phase == .picking }

    /// There is a movie, even if it is only being saved.
    var isRecording: Bool { screenRecording.countdown != nil }

    /// Asks what to record, or stops the movie.
    ///
    /// The bar can be used while it records: a capture or another card can come and go, and the movie still has its own card.
    ///
    /// - Parameter id: The task whose conversation it is made from. Without one, the movie is for a new task.
    func toggleRecording(inConversation id: String? = nil) {
        guard !isRecording else {
            stopRecording()
            return
        }
        guard screenRecording.phase == .idle, !state.isHidden, !voice.isBusy, voiceRequest == nil, !voiceNoteTakesTouch() else { return }

        if id == nil {
            recordingCard = openCard ?? parkedCard
            parkedCard = nil
        } else {
            recordingCard = nil
        }
        keptCard = nil
        recordingConversationID = id
        isOpen = false
        closePanel()
        markedZone = nil
        screenRecording.open(access: microphoneAccess)
    }

    /// Captures or records what was marked: both ask for it in the same way.
    ///
    /// - Parameter area: What was marked, or nil for a line, which is to be marked again.
    func take(marked area: CaptureArea?) {
        guard !isCapturing else {
            takeCapture(of: area)
            return
        }
        guard screenRecording.canStart else { return }
        switch area {
        case .area(let zone):
            markedZone = zone.rect
            startRecording(zone.rect)
        case .whole:
            markedZone = nil
            startRecording(nil)
        case nil:
            markedZone = nil
        }
    }

    /// Goes back to what was open, without a capture or a movie.
    func cancelZone() {
        guard !isCapturing else {
            cancelCapture()
            return
        }
        guard isChoosingZone else { return }
        screenRecording.cancel()
        giveBackRecordingCard()
    }

    /// Opens the card that waited for the movie, or the conversation that it was for.
    func giveBackRecordingCard() {
        keptCard = recordingCard
        recordingCard = nil
        guard let id = recordingConversationID else {
            giveBackCard()
            return
        }
        recordingConversationID = nil
        openConversation(id)
    }

    /// Drops the picture that is on its way: it must never take the place of the movie or of its card.
    func recordingPhaseChanged() {
        pendingCapture?.cancel()
        pendingCapture = nil
        isCapturing = false
        recordingTimer?.cancel()
        recordingTimer = nil
    }
}
#endif
