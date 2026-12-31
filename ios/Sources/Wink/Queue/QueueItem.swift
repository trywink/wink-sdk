#if os(iOS)
import Foundation
import WinkProtocol

/// A row of the queue: an instruction, and how it goes.
struct QueueItem: Identifiable, Equatable {
    let instruction: Instruction
    let stage: Stage
    /// When it was done, failed, withdrawn or given up.
    let finishedAt: Date?
    var notice: DeliveryNotice?
    var activity: Courier.DeliveryActivity?
    /// It was sent again already, or there is no way to know.
    var isRetryBlocked = false

    var id: String { instruction.id }
}

// MARK: - Its stage

extension QueueItem {
    enum Stage: Equatable {
        /// The computer does not have it yet.
        case toSend
        /// The computer has it, and no agent has said anything of it.
        case received
        /// An agent is on it. Its step can be empty.
        case working(String)
        /// It is done. The reply can be empty.
        case done(String)
        /// It could not be done. The reason can be empty.
        case failed(String)
        /// There was no news of it for so long that it was given up on this device alone.
        case discarded
        /// The user took it back.
        case withdrawn
    }

    var isToSend: Bool { stage == .toSend && activity == nil }

    var offersSend: Bool { isToSend && notice == nil }

    var isInProgress: Bool {
        switch stage {
        case .toSend: activity != nil
        case .received, .working: true
        case .done, .failed, .discarded, .withdrawn: false
        }
    }

    var isFinished: Bool { !isToSend && !isInProgress }

    var isDone: Bool {
        if case .done = stage { true } else { false }
    }

    var reply: String? {
        guard case .done(let reply) = stage, !reply.isEmpty else { return nil }
        return reply
    }

    /// Whether it belongs to the conversation of a task, and so it has no row of its own.
    var isMessage: Bool { instruction.thread != nil }
}

// MARK: - What can be done with it

@MainActor
extension QueueItem {
    var offersRetry: Bool {
        !isRetryBlocked && Wink.courier.canFollow(instruction.thread) && Wink.courier.canSendAgain(instruction)
    }

    var offersDiscard: Bool {
        guard case .failed = stage else { return false }
        return Wink.courier.canDiscard(instruction)
    }

    func discardRejectedMedia() {
        guard Startup.enabled, offersDiscard else { return }
        Wink.courier.discard(instruction)
    }
}
#endif
