import Foundation

/// Whether somebody is there to take a task, as the computer last said.
public struct Presence: Codable, Sendable, Equatable {
    /// The name of the agent.
    public var agent: String?
    /// The name of the computer.
    public var host: String?
    /// When the computer said it.
    public var lastSeen: Date
    /// Whether an agent waits for a task right now, or nil when the computer does not say.
    public var waiting: Bool?
    /// When the agent last did something: wait for a task, take a step, ask or answer.
    public var agentSeen: Date?

    /// Creates a presence, from now unless told otherwise.
    public init(agent: String? = nil, host: String? = nil, lastSeen: Date = Date(), waiting: Bool? = nil, agentSeen: Date? = nil) {
        self.agent = agent
        self.host = host
        self.lastSeen = lastSeen
        self.waiting = waiting
        self.agentSeen = agentSeen
    }
}

// MARK: - Attention

extension Presence {
    /// Who is on the other side: the computer is one thing, and an agent that takes the tasks is another.
    public enum Attention: String, Sendable, Equatable {
        /// The computer does not answer.
        case offline
        /// The computer takes the tasks, but no agent takes them from it.
        case unattended
        /// An agent takes the tasks, or is on one.
        case attended
    }

    /// How long an agent counts as at work after the last thing it did.
    public static let attendedFor: TimeInterval = 300

    /// How long the computer counts as connected after it last said so.
    private static let connectedFor: TimeInterval = 180

    /// Whether the computer is connected.
    public func isConnected(at now: Date = Date()) -> Bool { now.timeIntervalSince(lastSeen) < Self.connectedFor }

    /// Returns who is on the other side.
    ///
    /// When the computer says nothing of its agent, being connected is enough.
    public func attention(at now: Date = Date()) -> Attention {
        guard isConnected(at: now) else { return .offline }
        if waiting == true { return .attended }

        guard let agentSeen else { return waiting == nil ? .attended : .unattended }
        let isAgentAtWork = now.timeIntervalSince(agentSeen) < Self.attendedFor
        return isAgentAtWork ? .attended : .unattended
    }
}
