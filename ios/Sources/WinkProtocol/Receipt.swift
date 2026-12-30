import Foundation

/// How an instruction is going, as the computer says it.
public struct Receipt: Codable, Sendable, Equatable {
    /// A step in the life of an instruction.
    ///
    /// Each one includes those before it, and an instruction never goes back.
    public enum State: String, Codable, Sendable, Comparable, CaseIterable {
        /// It is on the computer.
        case received
        /// An agent is on it.
        case working
        /// The agent has finished.
        case done
        /// It could not be done.
        case failed

        /// Whether it is the end.
        public var isFinal: Bool { self == .done || self == .failed }

        /// Orders two states by how far each one goes. ``done`` and ``failed`` go as far as each other.
        public static func < (lhs: Self, rhs: Self) -> Bool { lhs.progress < rhs.progress }

        private var progress: Int {
            switch self {
            case .received: 0
            case .working: 1
            case .done, .failed: 2
            }
        }
    }

    /// The instruction it is about.
    public var id: String
    /// How far the instruction has got.
    public var state: State
    /// When the computer said so.
    public var at: Date
    /// The name of the agent.
    public var by: String?
    /// With ``State/working``: what the agent is doing now.
    public var step: String?
    /// With ``State/done``: the agent's answer.
    public var reply: String?
    /// With ``State/done``: a short name for the task, only to show it.
    public var title: String?
    /// With ``State/failed``: why.
    public var reason: String?
    /// With ``State/failed``: which of the computer's own reasons it is, for Wink to say it in the person's language.
    public var code: String?
    /// With ``code``: the branch or the log that it names.
    public var detail: String?

    /// Creates a receipt, without the title, code or detail that does not belong to `state`.
    public init(
        id: String,
        state: State,
        at: Date = Date(),
        by: String? = nil,
        step: String? = nil,
        reply: String? = nil,
        reason: String? = nil,
        title: String? = nil,
        code: String? = nil,
        detail: String? = nil
    ) {
        self.id = id
        self.state = state
        self.at = at
        self.by = by
        self.step = step
        self.reply = reply
        self.title = state == .done ? Self.displayTitle(title) : nil
        self.reason = reason
        self.code = state == .failed ? code : nil
        self.detail = self.code == nil ? nil : detail
    }

    /// Creates a receipt whose ``note`` is `note`, in the field that `state` keeps it in.
    public init(id: String, state: State, at: Date = Date(), by: String? = nil, note: String?) {
        self.init(
            id: id,
            state: state,
            at: at,
            by: by,
            step: state == .working ? note : nil,
            reply: state == .done ? note : nil,
            reason: state == .failed ? note : nil
        )
    }

    /// Reads a receipt.
    ///
    /// A ``title``, ``code`` or ``detail`` that cannot be read is left out, because none of them may cost the person the answer.
    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        try self.init(
            id: values.decode(String.self, forKey: .id),
            state: values.decode(State.self, forKey: .state),
            at: values.decode(Date.self, forKey: .at),
            by: values.decodeIfPresent(String.self, forKey: .by),
            step: values.decodeIfPresent(String.self, forKey: .step),
            reply: values.decodeIfPresent(String.self, forKey: .reply),
            reason: values.decodeIfPresent(String.self, forKey: .reason),
            title: try? values.decodeIfPresent(String.self, forKey: .title),
            code: try? values.decodeIfPresent(String.self, forKey: .code),
            detail: try? values.decodeIfPresent(String.self, forKey: .detail)
        )
    }
}

// MARK: - Texts

extension Receipt {
    /// The most that a step, a reply or a reason may measure, in bytes of UTF-8.
    public static let maxNoteBytes = 16_384

    /// The text that its state carries: the step, the reply or the reason.
    public var note: String? {
        switch state {
        case .received: nil
        case .working: step
        case .done: reply
        case .failed: reason
        }
    }

    /// Returns the beginning of `text` that fits in ``maxNoteBytes``, without cutting a character in two.
    public static func capped(_ text: String) -> String {
        guard text.utf8.count > maxNoteBytes else { return text }

        var byteCount = 0
        var end = text.startIndex
        for index in text.indices {
            byteCount += text[index].utf8.count
            guard byteCount <= maxNoteBytes else { break }
            end = text.index(after: index)
        }
        return String(text[..<end])
    }

    /// Returns a title as it is shown, or nil when it is empty, takes more than one line or is longer than 64 characters.
    public static func displayTitle(_ title: String?) -> String? {
        guard let title, title.utf8.count <= 256, title.unicodeScalars.count <= 64 else { return nil }

        let hasForbiddenCharacter = title.unicodeScalars.contains {
            CharacterSet.controlCharacters.contains($0) || CharacterSet.newlines.contains($0)
        }
        guard !hasForbiddenCharacter else { return nil }

        let trimmed = title.trimmingCharacters(in: .whitespaces)
        return trimmed.isEmpty ? nil : trimmed
    }
}
