#if os(iOS)
import Foundation
import WinkProtocol

// MARK: - What the user says

extension Wink {
    /// Gives the agent a new task.
    ///
    /// - Parameters:
    ///   - text: What to do.
    ///   - attachments: Its files: a capture, a recording of the screen, a voice note.
    ///   - view: The screen that was captured or recorded.
    ///   - recording: What was recorded of it.
    ///   - inReplyTo: The task whose reply this one answers.
    /// - Returns: Its identifier, or nil if it could not be written.
    @discardableResult
    public static func task(
        _ text: String,
        attachments: [URL] = [],
        view: Instruction.View? = nil,
        recording: Instruction.Recording? = nil,
        inReplyTo: String? = nil
    ) -> String? {
        send(text: text, attachments: attachments, view: view, recording: recording, inReplyTo: inReplyTo)
    }

    /// Says something else in the conversation of a task: more of it, or the answer to what its agent asks.
    ///
    /// - Parameters:
    ///   - id: The task.
    ///   - text: What to say.
    ///   - attachments: Its files.
    ///   - view: The screen that was captured or recorded.
    ///   - recording: What was recorded of it.
    ///   - answers: The question that it answers. The agent takes the first reply after a question as its answer, even without this.
    ///   - option: Which option of the question was chosen.
    /// - Returns: The identifier of the message, or nil if it could not be written.
    @discardableResult
    public static func reply(
        to id: String,
        _ text: String,
        attachments: [URL] = [],
        view: Instruction.View? = nil,
        recording: Instruction.Recording? = nil,
        answers: String? = nil,
        option: Int? = nil
    ) -> String? {
        send(
            text: text,
            attachments: attachments,
            view: view,
            recording: recording,
            thread: id,
            answers: answers,
            option: option
        )
    }
}

// MARK: - Any instruction

extension Wink {
    /// Sends an instruction with a file, or with none.
    ///
    /// - Returns: Its identifier, or nil if it could not be written.
    @discardableResult
    public static func send(
        text: String,
        attachment: URL?,
        kind: Instruction.Kind? = nil,
        refersTo: String? = nil,
        view: Instruction.View? = nil,
        recording: Instruction.Recording? = nil
    ) -> String? {
        send(text: text, attachments: attachment.map { [$0] } ?? [], kind: kind, refersTo: refersTo, view: view, recording: recording)
    }

    /// Sends an instruction with any number of files, which are copied.
    ///
    /// - Parameters:
    ///   - text: What it says.
    ///   - files: Its files. Each one keeps its name.
    ///   - kind: A correction or a cancellation of another one. Without it, a task or a message.
    ///   - refersTo: The one that it corrects or cancels.
    ///   - view: The screen that was captured or recorded.
    ///   - recording: What was recorded of it.
    ///   - retryOf: The one that failed, and this one repeats.
    ///   - inReplyTo: The one whose reply this one answers.
    ///   - thread: The task whose conversation it goes to, as a message.
    ///   - answers: The question of that conversation that it answers.
    ///   - option: Which option of the question was chosen.
    /// - Returns: Its identifier, or nil if it could not be written.
    @discardableResult
    public static func send(
        text: String,
        attachments files: [URL],
        kind: Instruction.Kind? = nil,
        refersTo: String? = nil,
        view: Instruction.View? = nil,
        recording: Instruction.Recording? = nil,
        retryOf: String? = nil,
        inReplyTo: String? = nil,
        thread: String? = nil,
        answers: String? = nil,
        option: Int? = nil
    ) -> String? {
        guard Startup.enabled else { return nil }
        return courier.send(
            text: text,
            attachments: files,
            kind: kind,
            refersTo: refersTo,
            view: view,
            recording: recording,
            retryOf: retryOf,
            inReplyTo: inReplyTo,
            thread: thread,
            answers: answers,
            option: option
        )
    }
}

// MARK: - Before the agent takes it

extension Wink {
    /// Changes the text of an instruction that the agent has not taken yet.
    ///
    /// - Returns: Whether it was changed. Otherwise the agent has it, and what can be sent is a correction.
    public static func rewrite(_ id: String, text: String) -> Bool {
        rewrite(id, text: text, replacing: nil)
    }

    /// Takes an instruction out of the queue.
    ///
    /// One that was on its way is asked back.
    public static func discard(_ id: String) {
        if Startup.enabled { courier.withdraw(id) }
    }

    typealias Replacement = Courier.Replacement

    /// Changes the text of an instruction, and its file if there is a new one.
    ///
    /// It is sent again with the same identifier.
    ///
    /// - Returns: Whether it was changed. Otherwise it stays as it was.
    static func rewrite(_ id: String, text: String, replacing newFile: Replacement?) -> Bool {
        Startup.enabled && courier.rewrite(id, text: text, replacing: newFile)
    }
}
#endif
