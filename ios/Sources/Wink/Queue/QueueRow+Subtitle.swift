#if os(iOS)
import Foundation

/// The second line of a row: what it is and how it goes, or why it does not go.
extension QueueRow {
    var subtitle: String {
        let record = Wink.courier.record
        if item.stage == .withdrawn { return L("Withdrawn") }
        if record.contains(item.id, in: .tooOld) { return L("ID expired. Send again with a new ID.") }
        if let notice = current.notice { return notice.text }
        if record.contains(item.id, in: .editFailed) { return L("The change could not be sent") }
        if let question { return L("Asks you: \(Markdown.firstWords(of: question.text))") }
        return pending.map(progress(ofMessage:)) ?? stageText
    }

    /// Says how the message that the agent has not finished goes.
    private func progress(ofMessage message: QueueItem) -> String {
        switch message.stage {
        case .toSend: (message.deliveryText ?? L("waiting for \(Wink.agentName)")).capitalizedFirst
        case .working(let step): (step.isEmpty ? L("the agent is working") : Markdown.plainWords(of: step)).capitalizedFirst
        case .received, .done, .failed, .discarded, .withdrawn: light.held.capitalizedFirst
        }
    }

    private var stageText: String {
        switch item.stage {
        case .toSend: return kind + " · " + waitText
        case .received, .working:
            return kind + " · " + agentText
        case .done(let reply): return doneText(hasReply: !reply.isEmpty)
        case .failed(let reason): return reason.isEmpty ? L("Could not be completed") : Markdown.plainWords(of: reason)
        case .withdrawn: return L("Withdrawn")
        case .discarded: return L("Discarded")
        }
    }

    private var agentText: String {
        guard case .working(let step) = item.stage else { return light.held }
        return step.isEmpty ? L("the agent is working") : Markdown.plainWords(of: step)
    }

    private var waitText: String {
        if let text = item.deliveryText { return text }
        let wasMadeOffline = Wink.courier.record.contains(item.id, in: .madeOffline)
        return wasMadeOffline ? L("offline when created") : L("waiting for \(Wink.agentName)")
    }

    private func doneText(hasReply: Bool) -> String {
        let text = hasReply ? L("Reply ready") : L("Done, no reply")
        return [text, item.finishedAt.map { ago($0) }].compactMap { $0 }.joined(separator: " · ")
    }

    /// What it is, and who sent it when it came from outside the app.
    private var kind: String {
        [item.kindLabel, item.instruction.from.map { L("from \($0)") }].compactMap { $0 }.joined(separator: " · ")
    }
}

extension String {
    /// It with a capital at the beginning, and the rest as it is.
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}
#endif
