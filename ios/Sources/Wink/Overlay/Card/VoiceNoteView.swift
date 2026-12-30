#if os(iOS)
import SwiftUI

/// The voice note that is being recorded or saved, in the place of the text.
struct VoiceNoteView: View {
    @ObservedObject var voice: VoiceRecorder
    /// In a conversation it has less room.
    let isCompact: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        VStack(alignment: .leading, spacing: 8) {
            Text(voice.isSaving ? L("Saving recording…") : L("Voice note"))
                .typeset(.caption)
                .foregroundStyle(Theme.text2)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 12) {
                Waveform(levels: voice.levels, height: isCompact ? 44 : 56, barWidth: 4)
                    .accessibilityHidden(true)
                time
            }
            .frame(maxWidth: .infinity, minHeight: isCompact ? 46 : 74)
            .padding(15)
            .background(Theme.surface, in: shape)
            .overlay(shape.strokeBorder(Theme.accent, lineWidth: 1))
        }
    }

    private var time: some View {
        let limit = RecordingCountdown.Limit.voice
        let elapsed = limit.elapsed(remaining: voice.remaining)
        return VStack(spacing: 2) {
            Text(verbatim: clock(TimeInterval(elapsed)))
                .typeset(isCompact ? .voiceTimeSmall : .voiceTime)
                .monospacedDigit()
                .foregroundStyle(Theme.accentText)
                .accessibilityLabel(spokenElapsedTime(elapsed))
                .accessibilityIdentifier("wink.voice-time")
            Text(L("Maximum \(clock(TimeInterval(limit.seconds)))"))
                .typeset(.caption)
                .foregroundStyle(Theme.text2)
        }
        .fixedSize()
    }
}

/// The buttons of a note that is being recorded: to stop it and keep it with the words, or to send everything at once.
struct VoiceActions: View {
    @ObservedObject var model: OverlayModel
    @ObservedObject var voice: VoiceRecorder
    /// The buttons of a conversation have names of their own in `ui/options.json`.
    let isInConversation: Bool

    private var canSubmit: Bool { isInConversation ? Wink.canReply : model.canSubmitCard }

    var body: some View {
        HStack(spacing: 8) {
            Spacer(minLength: 0)
            stopButton
            if !Wink.isOffline || canSubmit { sendButton }
        }
    }

    private var stopButton: some View {
        Button {
            if voice.isRecording { voice.stop {} }
        } label: {
            Image(systemName: "stop.circle")
                .font(.title2)
                .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .disabled(!voice.isRecording)
        .accessibilityLabel(L("Stop recording"))
        .accessibilityIdentifier(isInConversation ? "wink.talk-voice-stop" : "wink.voice-stop")
    }

    private var sendButton: some View {
        let canSend = voice.isRecording && canSubmit
        return Button {
            if voice.isRecording, canSubmit { model.toggleVoiceNote() }
        } label: {
            PinkPill(icon: "send", title: L("Send"), isEnabled: canSend)
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityIdentifier(isInConversation ? "wink.talk-voice-send" : "wink.voice-send")
    }
}

/// Says that a voice note could not be sent.
///
/// It is still there, with the words.
struct VoiceSendFailure: View {
    var body: some View {
        Text(L("Couldn’t send the voice note. Try again or discard it."))
            .typeset(.caption)
            .foregroundStyle(Theme.accentText)
            .fixedSize(horizontal: false, vertical: true)
    }
}
#endif
