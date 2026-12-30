import Foundation

/// When messages may go after some failed.
///
/// While the network or the whole service fails, all of them wait. One that fails by itself waits by itself, and the others go.
struct SendBackoff {
    /// From how many failures on the wait no longer grows.
    private static let maximumFailureCount = 6
    private static let maximumDelay: TimeInterval = 60

    /// Until when nothing goes.
    ///
    /// A connection that works says nothing of the requests: only one that is answered ends this wait before its time.
    private(set) var nextSend = Date.distantPast
    /// How many times in a row nothing was reached.
    private(set) var failureCount = 0
    /// Until when each one that failed by itself waits, and how many times it has.
    private var waits: [String: Date] = [:]
    private var failureCounts: [String: Int] = [:]
    /// The last one that the service answered with an error of its own.
    private var lastServiceError: String?

    /// Returns how long to wait before trying again: up to twice as long each time, and never as long as other devices.
    static func delay(doublings: Int) -> TimeInterval {
        min(maximumDelay, pow(2, Double(doublings))) * Double.random(in: 0.5...1)
    }

    private static func delay(afterFailures count: Int) -> TimeInterval {
        delay(doublings: count + 2)
    }
}

// MARK: - Waiting

extension SendBackoff {
    var isOver: Bool { nextSend <= Date() }

    /// Returns until when a message waits by itself, if it does.
    func wait(of id: String) -> Date? {
        waits[id].flatMap { $0 > Date() ? $0 : nil }
    }

    /// Lets one go before its time.
    mutating func endWait(of id: String) {
        waits[id] = nil
    }

    /// Lets everything go before its time, because the network or the service is back.
    mutating func end() {
        nextSend = .distantPast
        waits.removeAll()
    }
}

// MARK: - Failing

extension SendBackoff {
    /// Leaves one waiting by itself, longer each time.
    mutating func holdBack(_ id: String) -> Outcome {
        let count = min(failureCounts[id, default: 0] + 1, Self.maximumFailureCount)
        failureCounts[id] = count
        let retryAt = Date().addingTimeInterval(Self.delay(afterFailures: count))
        waits[id] = retryAt
        return .refused(.retrying(at: retryAt))
    }

    /// Chooses who waits after an error of the service: that one alone, or all of them when another one had just failed so.
    mutating func serviceFailed(_ id: String) -> Outcome {
        defer { lastServiceError = id }
        let hasAnotherFailed = lastServiceError != nil && lastServiceError != id
        return hasAnotherFailed ? .unreachable : holdBack(id)
    }

    /// Notes how one went, for those that go after it.
    ///
    /// One that was cancelled here, because the person took it back, says nothing of the network.
    mutating func note(_ outcome: Outcome, of id: String, isCancelled: Bool = false) {
        if case .refused(let refusal) = outcome, refusal.code == Refusal.Code.retryingAlone { return }
        if outcome == .unreachable {
            guard !isCancelled else { return }
            failureCount = min(failureCount + 1, Self.maximumFailureCount)
            nextSend = Date().addingTimeInterval(Self.delay(afterFailures: failureCount))
            return
        }
        failureCount = 0
        lastServiceError = nil
        failureCounts[id] = nil
        waits[id] = nil
        if nextSend != .distantPast { end() }
    }
}
