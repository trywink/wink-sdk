/// The names of the files and folders where the device and the computer keep the documents.
public enum Layout {
    /// The folder of the record on the device.
    public static let deviceFolder = "Wink"
    /// What was sent, with a folder for each instruction.
    public static let outbox = "outbox"
    /// The instructions that the computer has.
    public static let received = "received"
    /// The instructions that an agent is on, each with its step.
    public static let working = "working"
    /// The instructions that are done, each with its reply.
    public static let done = "done"
    /// The instructions that failed, each with its reason.
    public static let failed = "failed"
    /// The document of an instruction, inside its folder.
    public static let manifest = "instruction.json"
    /// The computer's last presence.
    public static let presence = "presence.json"
    /// The configuration of the app.
    public static let config = "config.json"
    /// The entries of the conversations, each in `<id>.json`.
    public static let thread = "thread"
    /// The entries of one conversation on the computer, one per line.
    public static let threadLog = "thread.jsonl"
    /// Where the computer keeps its own state.
    public static let hostState = ".wink"
}
