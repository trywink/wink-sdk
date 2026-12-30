#if os(iOS)
import WinkProtocol

extension Receipt {
    /// What Wink says of a state (docs/PROTOCOL.md#receipt).
    ///
    /// The computer's own reasons are said by their code. The words of the agent, and a code that this version does not know, are said as
    /// they came. The web SDK says the same.
    var said: String {
        guard state == .failed else { return note ?? "" }
        let detail = detail.flatMap { $0.isEmpty ? nil : $0 }
        if code == "cancelled" { return Self.cancellation(branches: detail) }
        guard let reason = code.flatMap(Self.reason(ofCode:)) else { return note ?? "" }
        return [reason, detail.map { L("Its log: \($0)") }].compactMap { $0 }.joined(separator: " ")
    }

    private static func reason(ofCode code: String) -> String? {
        switch code {
        case "text_too_long": L("This message exceeds the character limit.")
        case "attachment_invalid": L("The attachment could not be verified. Send it again.")
        case "attachment_too_large": L("The file is too large. Try a smaller attachment.")
        case "recording_too_long": L("This recording exceeds the duration allowed by your plan.")
        case "attachment_unreadable": L("The attachment could not be read. Send it again.")
        case "conversation_unknown": L("The conversation could not go on. Send a new instruction.")
        case "host_outdated":
            L("Wink on the computer is older than this app and could not read the task. Update it, then send the task again.")
        case "task_damaged": L("The task arrived damaged. Send it again.")
        case "task_unreadable":
            L("Wink on the computer could not read the task. Send it again; if it fails again, update Wink there and here.")
        case "cancelled": L("Cancelled.")
        case "agent_stopped": L("The agent stopped before finishing.")
        case "agent_interrupted": L("Wink restarted on the computer and the agent was interrupted.")
        case "host_stopped": L("Wink was stopped on the computer while the agent worked.")
        default: nil
        }
    }

    /// Says that a task was cancelled, and which branches of its work are kept.
    private static func cancellation(branches: String?) -> String {
        let kept = branches.map { $0.contains(", ") ? L("Its branches \($0) are kept.") : L("Its branch \($0) is kept.") }
        return [reason(ofCode: "cancelled"), kept].compactMap { $0 }.joined(separator: " ")
    }
}
#endif
