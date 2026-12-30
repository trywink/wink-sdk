import Foundation

/// What the light shows of the computer: whether it is connected, and whether an agent attends the channel.
///
/// What the transport does not know is nil, and leaves what the overlay holds of it as it was.
struct HostPresence: Sendable, Equatable {
    /// Whether the computer is connected to Wink Cloud, which is who says it.
    var connected: Bool?
    /// Since when that is so.
    var since: Date?
    /// What the computer last said of its agent.
    var attendance: Attendance?
    /// What the computer can take.
    var handles: RelayHandles?
    /// When the computer's present connection began, by this device's clock.
    ///
    /// What it said before does not count for this one.
    var speaksFrom: Date?
}

/// What a computer can take, as its signed presence says.
struct RelayHandles: Codable, Equatable, Sendable {
    var captures = false
    var recordings = false
    var voice = false
    /// The version of Wink Transfer that it opens, if any.
    var winkTransfer: Int?
}

// MARK: - The agent

extension HostPresence {
    /// Whether an agent would start on a new task at once, and if not why (docs/PROTOCOL.md#presence).
    struct Attendance: Sendable, Equatable, Codable {
        /// How long it counts after it arrives, in seconds, while the computer stays connected.
        ///
        /// The computer says it again when it changes, each time that it connects, and on demand when a device returns.
        private static let lifetime: TimeInterval = 24 * 3600

        /// When the computer said it, by its own clock.
        ///
        /// It only tells which of two is the later.
        var at: Date
        var agent: String?
        var attended: Bool
        var reason: String?
        /// When it arrived, by this device's clock.
        var heard: Date = .now

        /// Whether it still counts.
        func isRecent(at now: Date = .now) -> Bool {
            (0..<Self.lifetime).contains(now.timeIntervalSince(heard))
        }
    }

    /// What the computer last said of its agent, while it counts.
    func signal(at now: Date = .now) -> Attendance? {
        guard let attendance, attendance.isRecent(at: now), attendance.heard >= speaksFrom ?? .distantPast else { return nil }
        return attendance
    }
}

// MARK: - The connection

extension HostPresence {
    /// How long before the news of a connection something said on it can arrive, in seconds.
    private static let headStart: TimeInterval = 5

    /// Notes what Wink Cloud says of the computer's connection.
    ///
    /// What was said on an earlier connection stops counting. When this device did not see that one end, the time that it began tells
    /// that this is another.
    mutating func take(connected: Bool, since: Date?, at now: Date = .now) {
        if !connected {
            speaksFrom = now
        } else if self.connected == true, let known = self.since, since != known {
            speaksFrom = now.addingTimeInterval(-Self.headStart)
        }
        self.connected = connected
        self.since = since
    }
}
