import Foundation
import WinkProtocol

/// How a send, an edit or a withdrawal went.
enum Outcome: Sendable, Equatable {
    /// The other side has it, or no longer has it when it was a withdrawal.
    ///
    /// - Parameters:
    ///   - as: The instruction as it travelled, when the transport added to it. The next edit is built on it.
    ///   - expires: When the other side lets it go if the computer has not taken it, by the other side's clock.
    case accepted(as: Instruction? = nil, expires: Date? = nil)

    /// The computer has taken it already: too late to replace it or take it back.
    case taken

    /// A send whose identifier cannot be used, and which the other side never had, so it goes again with another one.
    ///
    /// This device's clock is off, another sender took the identifier, or it was written too long ago.
    ///
    /// - Parameter clockOffset: How far ahead of this device's clock the other side's is, when that was the reason.
    case newID(clockOffset: TimeInterval?)

    /// The other side holds it no longer, or cannot say whether it does.
    ///
    /// Nothing of it is left to change or take back. A send that ends so may have arrived earlier, and with another identifier the computer
    /// could do it twice, so it counts as expired.
    case gone

    /// The other side was not reached or did not answer: it goes again on a later round.
    case unreachable

    /// The other side answered that it does not take it.
    case refused(Refusal)
}

extension Outcome {
    /// Whether the next attempt must be with what went this time: the other side may have it, or has only asked to wait.
    var mustGoAgainAsItWent: Bool {
        switch self {
        case .unreachable: true
        case .refused(let refusal): refusal.reason == .tooManyOpen || refusal.retryAt != nil
        case .accepted, .taken, .newID, .gone: false
        }
    }
}
