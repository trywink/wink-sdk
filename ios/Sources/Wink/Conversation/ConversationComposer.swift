#if os(iOS)
import SwiftUI

/// What is written in the composer of each conversation, by task.
@MainActor final class Replies: ObservableObject {
    @Published var texts: [String: String] = [:]
}

/// Where the user writes in a conversation, with what can go with the words: a capture, a recording, a drawing or a voice note.
struct ConversationComposer: View {
    @ObservedObject var model: OverlayModel
    @ObservedObject var replies: Replies
    @ObservedObject var voice: VoiceRecorder
    @ObservedObject var state: OverlayState
    let item: QueueItem
    let isCompact: Bool
    let isWriting: FocusState<Bool>.Binding

    /// The words, which stay there while the conversation is closed.
    private var words: Binding<String> {
        Binding(get: { replies.texts[item.id] ?? "" }, set: { replies.texts[item.id] = $0 })
    }

    private var hasWords: Bool { !words.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Whether the words are few enough to go.
    private var wordsFit: Bool { UserText.accepts(words.wrappedValue) }

    var body: some View {
        VStack(alignment: .leading, spacing: isCompact ? 2 : 10) {
            if voice.isTakingNote {
                VoiceNoteView(voice: voice, isCompact: true)
                VoiceActions(model: model, voice: voice, isInConversation: true)
            } else {
                if voice.hasFailedToSend { VoiceSendFailure() }
                if let media = model.replyMedia[item.id], let first = media.files.first {
                    HStack(spacing: 8) {
                        Button {
                            isWriting.wrappedValue = false
                            model.compose(nil, inConversation: item.id)
                        } label: {
                            AttachmentThumbnail(file: first)
                                .badge(.count(media.files.count > 1 ? media.files.count : 0), diameter: 18, inset: 5)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("wink.draft-attachment")
                        .accessibilityLabel(L("View") + " · " + AttachmentViewer.label(of: first))
                        .accessibilityValue(Text(verbatim: String(media.files.count)))
                        field
                    }
                } else {
                    field
                }
                if let note = voice.readyNote { noteActions(note) } else { tools }
            }
        }
    }

    private var field: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        return TextField("", text: words, prompt: Text(L("Write a message")).foregroundStyle(Theme.text2), axis: .vertical)
            .lineLimit(1...(isCompact ? 1 : 5))
            .typeset(.body)
            .foregroundStyle(Theme.text)
            .tint(Theme.accent)
            .focused(isWriting)
            .accessibilityLabel(L("Write a message"))
            .padding(.vertical, isCompact ? 4 : 12)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: isCompact ? 40 : 48, alignment: .leading)
            .background(Theme.surface, in: shape)
            .overlay(shape.strokeBorder(isWriting.wrappedValue ? Theme.accent : Theme.border, lineWidth: 1))
            .contentShape(shape)
            .onTapGesture { isWriting.wrappedValue = true }
    }

    @ViewBuilder private func sendButton(isEnabled: Bool, action: @escaping () -> Void) -> some View {
        if Wink.isOffline && !Wink.canQueueReply {
            OfflineButton()
        } else {
            Button(action: action) {
                ComposerSendLabel(isEnabled: isEnabled)
            }
            .buttonStyle(.plain)
            .disabled(!isEnabled)
            .accessibilityIdentifier("wink.talk-send")
        }
    }
}

// MARK: - The tools

extension ConversationComposer {
    private var tools: some View {
        HStack(spacing: 4) {
            tool("wink.talk-capture", L("Capture")) {
                Icon(name: "capture", size: 20)
            } action: {
                model.startCapture(inConversation: item.id)
            }
            tool("wink.talk-record", model.isRecording ? L("Stop recording") : L("Record screen")) {
                recordFace
            } action: {
                model.toggleRecording(inConversation: item.id)
            }
            tool("wink.talk-draw", L("Draw")) {
                Icon(name: "draw", size: 20)
            } action: {
                model.startDrawing(inConversation: item.id)
            }
            if state.handles.voice, model.screenRecording.phase == .idle { voiceButton }
            Spacer(minLength: 8)
            CharacterBalance(text: words.wrappedValue).padding(.trailing, 4)
            let hasMessage = hasWords || model.replyMedia[item.id] != nil
            sendButton(isEnabled: Wink.canReply && wordsFit && hasMessage) { model.sendReply(in: item.id) }
        }
    }

    @ViewBuilder private var recordFace: some View {
        if model.isRecording {
            Circle().fill(Theme.accent).overlay(Icon(name: "stop", size: 20, color: Theme.onAccent))
        } else {
            RecordIcon(size: 20)
        }
    }

    private var voiceButton: some View {
        tool("wink.talk-voice", L("Record a voice note")) {
            Icon(name: "voice", size: 20)
                .frame(width: 40, height: 40)
                .background(Theme.surface, in: Circle())
        } action: {
            model.toggleVoiceNote()
        }
        .disabled(!wordsFit)
    }

    private func tool<Face: View>(
        _ identifier: String,
        _ label: String,
        @ViewBuilder face: () -> Face,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            face()
                .frame(width: 40, height: 40)
                .touchArea(CGSize(width: 40, height: 40))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - The voice note

extension ConversationComposer {
    /// What can be done with a note that is ready: listen to it, discard it or send it.
    private func noteActions(_ note: URL) -> some View {
        HStack(spacing: 0) {
            Button {
                isWriting.wrappedValue = false
                model.draftPreview = note
            } label: {
                Image(systemName: "play.circle").font(.title2).frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L("Voice note"))
            .accessibilityIdentifier("wink.talk-voice-preview")
            Spacer(minLength: 8)
            CharacterBalance(text: words.wrappedValue).padding(.trailing, 4)
            Button {
                model.discardReply(item.id)
            } label: {
                SmallButton(title: L("Discard"), kind: .outline)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("wink.discard")
            .padding(.trailing, 12)
            sendButton(isEnabled: wordsFit && Wink.canReply) { model.sendReadyNote() }
        }
    }
}
#endif
