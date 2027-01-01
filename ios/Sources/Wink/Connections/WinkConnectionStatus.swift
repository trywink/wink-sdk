import Foundation

/// How this device is connected to Wink Cloud, and the computer behind it.
///
/// It is a snapshot. It has no keys of the account, no invitation and no text of a message.
public struct WinkConnectionStatus: Equatable, Sendable {
    /// How this device is paired with a computer.
    public enum Pair: Sendable { case missing, pending, enrolled, revoked, otherRelay }

    /// How this device is paired.
    public let pair: Pair
    /// The project ID, or nil when this device has no project on this Wink Cloud.
    public let channel: String?
    let deviceID: String?
    /// Whether Wink Cloud is connected.
    public let relayConnected: Bool
    /// Whether the computer is connected, or nil when it is not known.
    public let computerConnected: Bool?
    /// Whether Wink Cloud takes no version of Wink as old as this app's.
    let outdated: Bool
    /// When the computer's last signed signal arrived, by this device's clock.
    public let lastSigned: Date?
    /// Whether the computer is connected and its last signed signal is recent.
    public let verified: Bool
    /// The name of the agent, while the computer is verified.
    public let agent: String?
    /// Whether an agent attends the computer.
    public let attended: Bool

    init(
        channel: String?,
        matches: Bool,
        pairing: Pairing?,
        reached: Bool,
        host: HostPresence,
        now: Date,
        deviceID: String? = nil,
        outdated: Bool = false
    ) {
        let usableChannel = matches ? channel : nil
        let hasChannel = usableChannel != nil
        let pair = Self.pair(matches: matches, hasChannel: hasChannel, pairing: pairing)
        let isEnrolled = pair == .enrolled
        let isConnected = hasChannel && reached && pair != .revoked
        let signal = isEnrolled ? host.signal(at: now) : nil
        let isVerified = isConnected && host.connected == true && signal != nil

        self.pair = pair
        self.channel = usableChannel
        self.deviceID = isEnrolled ? deviceID : nil
        self.outdated = hasChannel && !reached && outdated
        relayConnected = isConnected
        computerConnected = isConnected ? host.connected : nil
        lastSigned = isEnrolled ? host.attendance?.heard : nil
        verified = isVerified
        attended = isVerified && signal?.attended == true
        agent = isVerified ? signal?.agent : nil
    }

    private static func pair(matches: Bool, hasChannel: Bool, pairing: Pairing?) -> Pair {
        guard matches else { return .otherRelay }
        guard hasChannel else { return .missing }

        return switch pairing {
        case .paired: .enrolled
        case .revoked: .revoked
        case .unpaired, nil: .pending
        }
    }
}

// MARK: - The pairing

extension WinkConnectionStatus {
    /// An installation of the app on a channel, which is what a test or a weekly limit belongs to.
    struct Identity: Hashable {
        let channel: String
        let device: String
    }

    var identity: Identity? {
        guard pair == .enrolled, let channel, let deviceID else { return nil }
        return Identity(channel: channel, device: deviceID)
    }

    /// Whether a new pairing can be made.
    ///
    /// One with another Wink Cloud cannot serve the app any more, and the new one replaces it.
    var canRequestPairing: Bool { pair == .missing || pair == .revoked || pair == .otherRelay }

    /// Returns whether the user must see the connections before anything else.
    ///
    /// Folders of the computer have no pair. A linked device keeps its tools even while Wink Cloud is offline.
    static func needsConnections(_ pair: Pair?, restoringOffline: Bool = false) -> Bool {
        guard let pair else { return false }
        let isComingBack = pair == .pending && restoringOffline
        return pair != .enrolled && !isComingBack
    }
}

// MARK: - Wink Cloud

extension WinkConnectionStatus {
    /// What the row of Wink Cloud says.
    enum CloudState { case connecting, notPaired, revoked, differentRelay, pending, connected, offline, outdated }

    /// Returns what to say of Wink Cloud.
    ///
    /// What was last confirmed stays until a check answers.
    ///
    /// - Parameters:
    ///   - checking: Whether a check is on its way.
    ///   - undecided: Whether the connection is being made and has not failed.
    ///   - known: Whether Wink Cloud confirmed this device before.
    ///   - restored: Whether this device was linked when the app was closed.
    ///   - reachable: What the last check answered. It is not cleared to ask again.
    /// - Returns: The state.
    func cloudState(checking: Bool, undecided: Bool = false, known: Bool = false, restored: Bool = false, reachable: Bool?) -> CloudState {
        if reachable == false { return .offline }
        if outdated { return .outdated }

        switch pair {
        case .missing: return .notPaired
        case .revoked: return .revoked
        case .otherRelay: return .differentRelay
        case .pending:
            if undecided { return known ? .connected : .connecting }
            return restored ? .offline : .pending
        case .enrolled:
            let isConfirmed = relayConnected && (checking || reachable == true)
            let wasConfirmed = undecided && known
            if isConfirmed || wasConfirmed { return .connected }
            return undecided ? .connecting : .offline
        }
    }
}

// MARK: - The computer and its agent

extension WinkConnectionStatus {
    /// What the row of the computer says.
    enum Computer { case verified, disconnected, unknown }

    /// What the row of the agent says.
    enum Agent: Equatable {
        case attending(String?)
        case echo, nobody, unknown
    }

    /// The name with which a computer without an agent answers the tests.
    private static let echo = "Echo"

    /// Whether the computer can answer a test of the round trip.
    var canTestEcho: Bool { identity != nil && verified && !attended && agent == Self.echo }

    /// Returns what to say of the computer and of the agent.
    ///
    /// - Parameter held: What was last confirmed, while it is asked again.
    /// - Returns: The state of each.
    func peers(held: LastLight?) -> (computer: Computer, agent: Agent) {
        guard let held else { return peersNow }

        return switch held.light {
        case .green: (.verified, .attending(held.agent))
        case .yellow: (.verified, .nobody)
        case .echo: (.verified, .echo)
        case .orange: (.disconnected, .unknown)
        case .red, .waitingForStatus, .checking: (.unknown, .unknown)
        }
    }

    private var peersNow: (computer: Computer, agent: Agent) {
        guard verified else { return (computerConnected == false ? .disconnected : .unknown, .unknown) }
        if attended { return (.verified, .attending(agent)) }
        return (.verified, agent == Self.echo ? .echo : .nobody)
    }

    /// Returns how long ago the computer's last signed signal arrived, in seconds.
    func signedSecondsAgo(at now: Date) -> Int? {
        guard let lastSigned else { return nil }
        let seconds = now.timeIntervalSince(lastSigned)
        guard seconds >= 0, seconds < Double(Int.max) else { return nil }
        return Int(seconds)
    }
}
