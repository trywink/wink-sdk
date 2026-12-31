#if os(iOS)
import AVFoundation
import ReplayKit

/// The microphone, for the movies and for the voice notes.
extension OverlayModel {
    /// What can be done with the microphone now.
    var microphoneAccess: ScreenRecording.MicrophoneAccess {
        microphoneAccess(support: microphoneSupport)
    }

    private var microphoneSupport: ScreenRecording.Support {
        ScreenRecording.Support(hasVoice: state.handles.voice, isRevoked: state.isPairingRevoked)
    }

    /// The microphone is there, and the user lets the app use it.
    private var canHear: Bool {
        AVAudioApplication.shared.recordPermission == .granted && AVAudioSession.sharedInstance().isInputAvailable
    }

    private func microphoneAccess(support: ScreenRecording.Support) -> ScreenRecording.MicrophoneAccess {
        // To ask for it, the system requires the app to say what it is for.
        let usage = Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") as? String
        let hasUsage = usage?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
        guard support.isOffered, hasUsage, AVAudioSession.sharedInstance().isInputAvailable else { return .unavailable }
        switch AVAudioApplication.shared.recordPermission {
        case .granted: return .granted
        case .undetermined: return .ask
        case .denied: return .denied
        @unknown default: return .unavailable
        }
    }

    /// Takes a change in what can be done with the microphone, for whatever is using it or about to.
    ///
    /// - Parameters:
    ///   - support: What the computer allows, if that is what changed.
    ///   - isEnabled: Whether the microphone of the recorder is on, if that is what changed.
    func refreshMicrophone(support: ScreenRecording.Support? = nil, isEnabled: Bool? = nil) {
        let support = support ?? microphoneSupport
        if support.isRevoked { discardVoiceNotes() }
        if let voiceRequest, !microphoneAccess(support: support).isPossible { voiceRequest.cancel() }
        if voice.isRecording, support.isRevoked || !canHear { voice.cancel() }
        refreshRecording(support: support, isEnabled: isEnabled)
    }

    private func refreshRecording(support: ScreenRecording.Support, isEnabled: Bool?) {
        let recorder = RPScreenRecorder.shared()
        switch screenRecording.phase {
        case .picking, .starting:
            screenRecording.refresh(microphoneAccess(support: support))
            if screenRecording.phase == .cancelled { recorder.isMicrophoneEnabled = false }
        case .recording:
            let action = screenRecording.microphoneAction(
                support: support,
                hasPermission: AVAudioApplication.shared.recordPermission == .granted,
                hasInput: AVAudioSession.sharedInstance().isInputAvailable,
                isOn: isEnabled ?? recorder.isMicrophoneEnabled
            )
            switch action {
            case .keep: break
            case .stop: stopRecording()
            case .discard: if screenRecording.stop() { discardRecording() }
            }
        case .idle, .cancelled, .stopping:
            break
        }
    }

    /// Deletes every voice note that is not sent yet, as this device is no longer paired.
    private func discardVoiceNotes() {
        showCardAgain()
        draftID = UUID()
        voice.discardPending()
        replyNotes.values.forEach(VoiceNote.discard)
        replyNotes = [:]
        // A card that no longer has its note deletes it.
        parkedCard?.note = nil
        keptCard?.note = nil
        recordingCard?.note = nil
        guard savedDrawings.contains(where: { $0.card.note != nil }) else { return }
        // Remove the audio first. Even a failed index write cannot restore the recording.
        savedDrawings = savedDrawings.compactMap { entry in
            guard let note = entry.card.note else { return entry }
            VoiceNote.discard(note)
            var card = entry.card
            card.note = nil
            guard !card.media.files.isEmpty || !card.text.isEmpty else { return nil }
            return StoredDrawing(id: entry.id, card: card)
        }
        try? StoredDrawing.save(savedDrawings)
    }
}
#endif
