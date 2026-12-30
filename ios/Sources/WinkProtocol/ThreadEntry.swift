import Foundation

/// Something said in a conversation that is not one of the person's messages.
///
/// The computer writes them all. What the person says from the app is an ``Instruction`` of the kind ``Instruction/Kind/message``.
public struct ThreadEntry: Codable, Sendable, Equatable, Identifiable {
    /// What an entry is.
    public enum Kind: String, Codable, Sendable {
        /// What the agent is doing now.
        case step
        /// Something that the agent tells the person.
        case note
        /// Something that the agent asks. It waits for the answer.
        case question
        /// The answer to the instruction in ``ThreadEntry/about``, which is done.
        case reply
        /// Why the instruction in ``ThreadEntry/about`` failed.
        case reason
        /// A task that the person sent from outside the app.
        case task
        /// A message that the person sent from outside the app.
        case message
    }

    /// The most options that a question may have.
    public static let maxOptions = 8
    /// The most characters that the tag of a question may have.
    public static let maxHeader = 12

    /// Its identifier, in the form of an instruction's: sorting entries by it sorts them by time.
    public var id: String
    /// The task that started the conversation.
    public var thread: String
    /// When it was said.
    public var at: Date
    /// Who said it: the name of the agent, or of who sent a task or a message.
    public var by: String?
    /// What it is.
    public var kind: Kind
    /// What it says, at most ``Receipt/maxNoteBytes``.
    public var text: String
    /// With ``Kind/question``: at most ``maxOptions`` labels to tap.
    ///
    /// The person can always write instead.
    public var options: [String]?
    /// With ``options``: whether the person can choose several, which come back in one message, joined by commas.
    public var multiple: Bool?
    /// With ``Kind/question``: a tag of at most ``maxHeader`` characters.
    public var header: String?
    /// The instruction it is about, which for a task or a message from outside the app is its own identifier.
    public var about: String?
    /// With ``Kind/task`` and ``Kind/message``: the files that came with it, which stay on the computer.
    public var attachments: [Instruction.Attachment]?

    /// Creates an entry, new and from now unless told otherwise.
    public init(
        id: String = WinkProtocol.makeID(),
        thread: String,
        at: Date = Date(),
        by: String? = nil,
        kind: Kind,
        text: String,
        options: [String]? = nil,
        multiple: Bool? = nil,
        header: String? = nil,
        about: String? = nil,
        attachments: [Instruction.Attachment]? = nil
    ) {
        self.id = id
        self.thread = thread
        self.at = at
        self.by = by
        self.kind = kind
        self.text = text
        self.options = options
        self.multiple = multiple
        self.header = header
        self.about = about
        self.attachments = attachments
    }
}
