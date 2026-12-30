#if os(iOS)
import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// The circle that ticks a follow-up is there only when its agent is done with it.
@MainActor struct FollowUpTickTests {
    @Test(
        arguments: [
            (.received, .done(""), false), (.working("Reading"), .done(""), false),
            (.done("Ready"), .toSend, false), (.done("Ready"), .received, false), (.failed("No"), .working(""), false),
            (.done("Ready"), .done(""), true), (.done("Ready"), .withdrawn, true), (.failed("No"), .failed(""), true),
            (.discarded, .done(""), true),
        ] as [(QueueItem.Stage, QueueItem.Stage, Bool)]
    )
    func aFollowUpSettlesWithItsLastMessage(task: QueueItem.Stage, message: QueueItem.Stage, isSettled: Bool) {
        let state = OverlayState()
        let item = QueueItem(instruction: Instruction(text: "Make it blue"), stage: task, finishedAt: nil)
        let said = QueueItem(instruction: Instruction(kind: .message, text: "And bigger"), stage: message, finishedAt: nil)
        state.items = [item]
        state.messages = [item.id: [said]]
        #expect(state.followUps == [item])
        #expect(state.hasSettled(item) == isSettled)
    }

    /// The task is over, and its agent asks something about what was said after.
    @Test func onlyWorkInThisConversationSpins() {
        let state = OverlayState()
        let root = QueueItem(instruction: Instruction(text: "Task"), stage: .working("Reading"), finishedAt: nil)
        let done = QueueItem(instruction: root.instruction, stage: .done("Ready"), finishedAt: nil)
        let reply = QueueItem(instruction: Instruction(kind: .message, text: "More"), stage: .working(""), finishedAt: nil)
        #expect(state.workingIDs(in: root) == [root.id])
        #expect(state.workingIDs(in: done).isEmpty)
        state.messages = [root.id: [reply]]
        #expect(state.workingIDs(in: done) == [reply.id])
        let question = ThreadEntry(id: WinkProtocol.makeID(at: .distantFuture), thread: root.id, kind: .question, text: "How?")
        state.entries = [root.id: [question]]
        #expect(state.workingIDs(in: root).isEmpty)
    }

    @Test func aQuestionAboutAFinishedTaskIsAwaited() {
        let state = OverlayState()
        let item = QueueItem(instruction: Instruction(text: "Make it blue"), stage: .done("Ready"), finishedAt: nil)
        let instruction = Instruction(kind: .message, text: "And bigger")
        let question = ThreadEntry(
            id: WinkProtocol.makeID(at: .distantFuture),
            thread: item.id,
            kind: .question,
            text: "How much?"
        )
        state.items = [item]
        state.entries = [item.id: [question]]
        #expect(state.awaitedQuestion(in: item) == nil && state.asking.isEmpty, "nobody works on it")
        state.messages = [item.id: [QueueItem(instruction: instruction, stage: .working(""), finishedAt: nil)]]
        #expect(state.awaitedQuestion(in: item) == question && state.asking == [item])
        state.messages = [item.id: [QueueItem(instruction: instruction, stage: .done(""), finishedAt: nil)]]
        #expect(state.awaitedQuestion(in: item) == nil && state.asking.isEmpty)
    }
}
#endif
