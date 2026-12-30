#if os(iOS)
import SwiftUI
import WinkProtocol

// MARK: - The task

extension ConversationCard {
    /// The task, on top of all: its thumbnail and all its words.
    var task: some View {
        let text = item.instruction.text
        let hasWords = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(alignment: .top, spacing: 12) {
            taskThumbnail
            VStack(alignment: .leading, spacing: 4) {
                Text(hasWords ? text : item.kindLabel)
                    .typeset(.itemTitle)
                    .foregroundStyle(Theme.text)
                    .textSelection(.enabled)
                if let sender = item.instruction.from {
                    Text(L("from \(sender)").capitalizedFirst)
                        .typeset(.caption)
                        .foregroundStyle(Theme.text2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    @ViewBuilder private var taskThumbnail: some View {
        if AttachmentViewer.file(of: item) != nil {
            Button {
                isWriting = false
                withAnimation(.easeOut(duration: 0.15)) { model.viewedItem = item }
            } label: {
                ItemThumbnail(item: item)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L("View") + " · " + item.kindLabel)
            .accessibilityIdentifier("wink.view-attachment")
        } else {
            ItemThumbnail(item: item)
        }
    }
}

// MARK: - What the agent said

extension ConversationCard {
    @ViewBuilder func entry(_ entry: ThreadEntry, isWorking: Bool) -> some View {
        switch entry.kind {
        case .step: ConversationStep(text: entry.text, isWorking: isWorking)
        case .note: agentText(entry.text)
        case .question: question(entry)
        case .reply: reply(entry)
        case .reason: reason(entry.text)
        // They show as messages of the user.
        case .task, .message: EmptyView()
        }
    }

    private func agentText(_ text: String) -> some View {
        AgentBubble {
            AgentText(text: text, go: go)
        }
    }

    /// The reply to a message is one more thing that the agent says.
    ///
    /// That of the task can be copied.
    @ViewBuilder private func reply(_ entry: ThreadEntry) -> some View {
        if entry.text.isEmpty {
            EmptyView()
        } else if (entry.about ?? item.id) == item.id {
            ConversationAnswer(text: entry.text, go: go) { isWriting = true }
        } else {
            agentText(entry.text)
        }
    }

    private func reason(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(L("Could not be completed"))
                .typeset(.caption)
                .foregroundStyle(Theme.accentText)
                .padding(.horizontal, 6)
            if !text.isEmpty { agentText(text) }
        }
    }
}

// MARK: - Its questions

extension ConversationCard {
    private var messages: [QueueItem] { state.messages[item.id] ?? [] }

    private func question(_ question: ThreadEntry) -> some View {
        ConversationQuestion(
            question: question,
            isOpen: isOpen(question),
            marked: isOpen(question) ? picked[question.id] ?? [] : chosenOptions(of: question),
            choose: { choose($0, of: question) },
            sendPicked: { sendPicked(of: question) },
            go: go
        )
    }

    /// Whether nothing answers it, and the user has written nothing after it.
    private func isOpen(_ question: ThreadEntry) -> Bool {
        !messages.contains { $0.instruction.answers == question.id || $0.id > question.id }
    }

    /// Returns the options that the user's answer chose, by its number or by its words.
    private func chosenOptions(of question: ThreadEntry) -> Set<Int> {
        guard let answer = messages.first(where: { $0.instruction.answers == question.id })?.instruction else { return [] }
        if let option = answer.option { return [option] }
        let words = Set(answer.text.components(separatedBy: ", "))
        return Set((question.options ?? []).enumerated().filter { words.contains($0.element) }.map(\.offset))
    }

    /// Sends an option, or picks it when the question takes several.
    private func choose(_ index: Int, of question: ThreadEntry) {
        guard isOpen(question), let options = question.options, options.indices.contains(index) else { return }
        if question.multiple == true {
            picked[question.id, default: []].formSymmetricDifference([index])
        } else {
            if Wink.canReply {
                model.sendReply(in: item.id, words: options[index], answers: question.id, option: index)
            } else if Wink.isOffline, #available(iOS 26, *) {
                Wink.showConnections()
            }
        }
    }

    /// Sends the options that were picked as one message.
    private func sendPicked(of question: ThreadEntry) {
        let options = question.options ?? []
        let words = (picked[question.id] ?? []).sorted().filter(options.indices.contains).map { options[$0] }
        guard !words.isEmpty else { return }
        let wasSent = model.sendReply(in: item.id, words: words.joined(separator: ", "), answers: question.id)
        if wasSent { picked[question.id] = nil }
    }
}

// MARK: - What the user said

extension ConversationCard {
    func message(_ message: QueueItem) -> some View {
        HStack(spacing: 0) {
            Spacer(minLength: AgentBubble<EmptyView>.freeWidth)
            VStack(alignment: .trailing, spacing: 4) {
                bubble(message)
                ConversationRetry(model: model, voice: voice, state: state, task: item, row: message)
                if let status = status(of: message) {
                    Text(status)
                        .typeset(.caption)
                        .foregroundStyle(Theme.text2)
                        .padding(.horizontal, 6)
                }
            }
        }
    }

    private func bubble(_ message: QueueItem) -> some View {
        let text = message.instruction.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: 18,
            bottomLeadingRadius: 18,
            bottomTrailingRadius: 6,
            topTrailingRadius: 18,
            style: .continuous
        )
        return VStack(alignment: .leading, spacing: 0) {
            if message.media != .text { attachment(of: message) }
            if !text.isEmpty { Text(text).typeset(.message).textSelection(.enabled) }
        }
        .foregroundStyle(Theme.selectedFg)
        .padding(.vertical, 10)
        .padding(.horizontal, 14)
        .background(Theme.selectedBg, in: shape)
    }

    @ViewBuilder private func attachment(of message: QueueItem) -> some View {
        if AttachmentViewer.file(of: message) != nil {
            Button {
                isWriting = false
                model.viewedItem = message
            } label: {
                ItemThumbnail(item: message)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L("View") + " · " + message.kindLabel)
        } else {
            Text(message.kindLabel).typeset(.caption).opacity(0.75)
        }
    }

    /// Says who sent a message, when it was not this app, and how it goes.
    private func status(of message: QueueItem) -> String? {
        let parts = [message.instruction.from.map { L("from \($0)") }, progress(of: message)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ").capitalizedFirst
    }

    /// Says how a message goes, but for one that failed, whose reason is in the conversation.
    private func progress(of message: QueueItem) -> String? {
        switch message.stage {
        case .withdrawn:
            let wasCounted = Wink.courier.record.contains(message.id, in: .counted)
            return wasCounted ? L("Withdrawn · counted as a send") : L("Withdrawn")
        case .toSend: return message.notice?.text ?? message.deliveryText ?? L("Queued")
        case .received: return state.light.held
        case .working: return L("\(Wink.agentName) has it")
        case .done: return L("Handled")
        case .failed: return nil
        case .discarded: return L("Could not be completed")
        }
    }
}
#endif
