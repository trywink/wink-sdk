import Foundation
import WinkProtocol

/// How the connection with the agent is (docs/PROTOCOL.md#the-light).
///
/// It comes from three facts: whether this device reaches Wink Cloud, whether the computer is connected, and what the computer says of
/// its agent. A task never changes it.
enum ChannelLight: Equatable, Codable {
    /// This device does not reach Wink Cloud.
    case red
    /// The computer is not connected.
    case orange(since: Date?)
    /// No agent attends the channel.
    case yellow(reason: String?)
    /// Only the test agent, which repeats what it gets, attends it.
    case echo
    /// The computer is connected, and has not said how its agent is.
    case waitingForStatus
    case green
    /// Wink Cloud has not answered yet, and there is no earlier light to show.
    case checking
}

// MARK: - From the facts

extension ChannelLight {
    /// The name of the test agent, as the computer says it.
    private static let echoAgent = "Echo"

    init(link: Link?, host: HostPresence, now: Date = .now) {
        guard link?.reached == true else {
            self = .red
            return
        }
        guard host.connected == true else {
            self = .orange(since: host.since)
            return
        }
        guard let status = host.signal(at: now) else {
            self = .waitingForStatus
            return
        }
        if status.attended {
            self = .green
        } else {
            self = status.agent == Self.echoAgent ? .echo : .yellow(reason: status.reason)
        }
    }
}

// MARK: - What it means

extension ChannelLight {
    /// The state of one of the three: Wink Cloud, the computer or the agent.
    enum State {
        case online, offline, unknown, checking, unavailable, echo, ready
    }

    var path: (relay: State, computer: State, agent: State) {
        switch self {
        case .red: (.offline, .unknown, .unknown)
        case .checking: (.unknown, .unknown, .unknown)
        case .orange: (.online, .offline, .unknown)
        case .waitingForStatus: (.online, .online, .checking)
        case .echo: (.online, .online, .echo)
        case .yellow: (.online, .online, .unavailable)
        case .green: (.online, .online, .ready)
        }
    }

    /// Whether the computer is connected.
    var reachesComputer: Bool {
        switch self {
        case .yellow, .echo, .waitingForStatus, .green: true
        case .red, .orange, .checking: false
        }
    }

    /// Whether a task shows the light in place of the spinner: the computer has it, and no agent is there to take it.
    func showsLamp(for receipt: Receipt.State?) -> Bool {
        self != .green && receipt == .received
    }
}
