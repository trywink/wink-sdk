#if os(iOS)
import SwiftUI

/// The card where the user says what to do, in writing or with a voice note.
///
/// It is for a new task, with or without a capture or a recording, for a reply, and to change an instruction of the queue.
struct Card: View {
    @ObservedObject var model: OverlayModel
    @ObservedObject var voice: VoiceRecorder
    @ObservedObject var state: OverlayState
    @FocusState private var isWriting: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: isCompact ? 2 : 16) {
            if !isCompact || !hasSomethingOver { header }
            if voice.isTakingNote {
                VoiceNoteView(voice: voice, isCompact: false)
                VoiceActions(model: model, voice: voice, isInConversation: false)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    if !isCompact { subject }
                    if voice.hasFailedToSend { VoiceSendFailure() }
                    field
                }
                if model.editedItem == nil || !Wink.isOffline { actions }
            }
        }
        .padding(isCompact ? 6 : 20)
        .elevated(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .task(id: [state.isHidden, voice.isTakingNote, model.isCapturing]) { await takeFocus() }
    }

    /// The keyboard leaves so little room that only what is needed to write fits.
    private var isCompact: Bool {
        let room = (model.keyboardTop ?? model.stage.height) - model.insets.top
        return !voice.isTakingNote && room < 340
    }

    /// The time of a recording or a notice is over the card, and needs the room of the header.
    private var hasSomethingOver: Bool { model.isRecording || model.recordingFailure != nil }

    /// Makes it ready to type as soon as it is on the screen, and again when what was over it is gone.
    private func takeFocus() async {
        // SwiftUI can ignore the first try, while the card is still coming.
        for milliseconds in [0, 150, 400] {
            if milliseconds > 0 { try? await Task.sleep(for: .milliseconds(milliseconds)) }
            let isOpen = model.panel == .card && !model.isSubmittingCard
            let isCovered = state.isHidden || model.isCapturing || voice.isTakingNote
            guard !Task.isCancelled, isOpen, !isCovered, !isWriting else { return }
            isWriting = true
        }
    }
}

// MARK: - What it is about

extension Card {
    private var header: some View {
        HStack(spacing: 8) {
            Icon(name: icon, color: Theme.accent)
            Text(title)
                .typeset(.title)
                .foregroundStyle(Theme.text)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
            Spacer(minLength: 8)
            if model.editedItem != nil, Wink.isOffline { OfflineButton(isCompact: true) }
            if let attachment = model.shownAttachment {
                preview(of: attachment, label: title, count: model.shownAttachments.count)
            }
            if let note = voice.readyNote { preview(of: note, label: L("Voice note")) }
            CloseButton(identifier: "wink.close-card") { model.closeCard() }
        }
        .frame(minHeight: 36)
    }

    private var title: String {
        if isCompact, let conversationTitle { return conversationTitle }
        if model.editedItem != nil { return L("Edit instruction") }
        if let attachment = model.attachment { return attachment.isMovie ? L("Recording ready") : L("Capture ready") }
        if voice.readyNote != nil { return L("Voice note") }
        return L("New instruction")
    }

    private var icon: String {
        if model.editedItem != nil { return "draw" }
        if model.answeredItem != nil { return "reply" }
        if let attachment = model.attachment { return attachment.isMovie ? "record" : "capture" }
        if voice.readyNote != nil { return "voice" }
        return "chat"
    }

    /// The task whose conversation it writes to, or what it asks for.
    @ViewBuilder private var subject: some View {
        if let conversationTitle {
            Text(conversationTitle)
                .typeset(.caption)
                .foregroundStyle(Theme.onAccentSoft)
                .lineLimit(1)
                .truncationMode(.tail)
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(Theme.accentSoft, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else {
            Text(prompt)
                .typeset(.caption)
                .foregroundStyle(Theme.text2)
                .lineLimit(2)
        }
    }

    private var conversationTitle: String? {
        guard let id = model.cardConversationID else { return nil }
        let title = state.items.first { $0.id == id }?.title ?? ""
        return L("In: \(title)")
    }

    /// What it asks for, or the beginning of the reply that it answers.
    private var prompt: String {
        guard let reply = model.answeredItem?.reply else { return L("What should it do?") }
        let maximumLength = 70
        let line = reply.split(whereSeparator: \.isNewline).first.map(String.init) ?? reply
        let start = line.count > maximumLength ? "\(line.prefix(maximumLength))…" : line
        let quote = "“\(start)”"
        return L("Answering \(quote)")
    }

    private func preview(of file: URL, label: String, count: Int = 1) -> some View {
        Button {
            guard FileManager.default.fileExists(atPath: file.path) else { return }
            isWriting = false
            model.draftPreview = file
        } label: {
            AttachmentThumbnail(file: file)
                .badge(.count(count > 1 ? count : 0), diameter: 18, inset: 5)
                .touchArea(CGSize(width: AttachmentThumbnail.side, height: AttachmentThumbnail.side))
        }
        .buttonStyle(.plain)
        .disabled(voice.isTakingNote)
        .accessibilityLabel(L("View") + " · " + label)
        .accessibilityValue(Text(verbatim: count > 1 ? String(count) : ""))
        .accessibilityIdentifier("wink.draft-attachment")
    }
}

// MARK: - Writing it

extension Card {
    private var field: some View {
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        return TextField("", text: $model.text, axis: .vertical)
            .textFieldStyle(.plain)
            // It has all its lines from the beginning, so that the buttons stay where they are.
            .lineLimit(isCompact ? 1 : 5, reservesSpace: true)
            .fixedSize(horizontal: false, vertical: true)
            .font(.custom(TextStyle.body.font, size: TextStyle.body.size, relativeTo: .body))
            .foregroundStyle(Theme.text)
            .tint(Theme.accent)
            .focused($isWriting)
            .accessibilityLabel(L("What should it do?"))
            .frame(maxWidth: .infinity, minHeight: isCompact ? 24 : nil, alignment: .topLeading)
            .padding([.top, .leading, .bottom], 8)
            .padding(.trailing, CharacterBalance.maxDiameter + (isCompact ? 10 : 16))
            .overlay(alignment: .topTrailing) {
                CharacterBalance(text: model.text)
                    .padding(.trailing, isCompact ? 6 : 10)
                    .padding(.top, isCompact ? -3 : 1)
                    .allowsHitTesting(false)
            }
            .background(Theme.surface, in: shape)
            .overlay(shape.strokeBorder(isWriting ? Theme.accent : Theme.border, lineWidth: 1))
            .contentShape(Rectangle())
            .onTapGesture { isWriting = true }
    }

    private var actions: some View {
        HStack(spacing: 0) {
            if canRecordNote { voiceButton }
            Spacer(minLength: 8)
            if model.editedItem == nil { discardButton.padding(.trailing, 12) }
            if Wink.isOffline && !model.canSubmitCard { OfflineButton() } else { sendButton }
        }
        .frame(minHeight: 44)
    }

    /// There is one note at most, and none for an instruction that is being changed.
    private var canRecordNote: Bool {
        let isFree = voice.readyNote == nil && model.screenRecording.phase == .idle
        return model.editedItem == nil && isFree && state.handles.voice
    }

    private var voiceButton: some View {
        Button {
            model.toggleVoiceNote()
        } label: {
            Icon(name: "voice", size: 20)
                .frame(width: 44, height: 44)
                .background(Theme.surface, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Record a voice note"))
        .disabled(!UserText.accepts(model.text))
        .accessibilityIdentifier("wink.voice")
    }

    private var discardButton: some View {
        let draftID = model.draftID
        return Button {
            // A tap that comes late must not discard the next card.
            guard model.draftID == draftID else { return }
            model.discardCard()
        } label: {
            SmallButton(title: L("Discard"), kind: .outline)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("wink.discard")
        .id(draftID)
    }

    private var sendButton: some View {
        let canSend = model.hasSomethingToSend && model.canSubmitCard
        return Button {
            model.submitCard()
            if model.isSubmittingCard { isWriting = false }
        } label: {
            ComposerSendLabel(isEnabled: canSend)
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityIdentifier("wink.send")
    }
}
#endif
