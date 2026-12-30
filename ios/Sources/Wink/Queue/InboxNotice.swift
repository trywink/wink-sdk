import Foundation

/// What the inbox says of the connection when it is not all right.
///
/// An app that uses no Wink Cloud has no pairing, and is told when its computer was last heard.
enum InboxNotice: Equatable {
    case notPaired, pending, revoked, differentRelay
    case unreachable, outdated, neverConnected
    case computerOffline(Date)
    case lastContact(minutes: Int)
    case lastConnection(Date?)
    case checking, waiting, echo
    case unattended(String?)
}

extension InboxNotice {
    /// Chooses what to say.
    ///
    /// The pairing goes before the light.
    ///
    /// - Parameters:
    ///   - pair: How this device is paired, or nil for an app that uses no Wink Cloud.
    ///   - light: How the connection is.
    ///   - lastSeen: When the computer was last heard, without Wink Cloud.
    ///   - now: The time now.
    ///   - outdated: Whether Wink Cloud no longer takes this version.
    ///   - resting: The paired device is showing local history.
    ///   - checked: The last time the device heard from Wink Cloud.
    /// - Returns: The notice, or nil when there is nothing to say.
    static func current(
        pair: WinkConnectionStatus.Pair?,
        light: ChannelLight,
        lastSeen: Date? = nil,
        now: Date = .now,
        outdated: Bool = false,
        resting: Bool = false,
        checked: Date? = nil
    ) -> InboxNotice? {
        switch pair {
        case .missing: return .notPaired
        case .pending: return .pending
        case .revoked: return .revoked
        case .otherRelay: return .differentRelay
        case .enrolled where resting: return .lastConnection(checked)
        case .enrolled, nil: break
        }
        switch light {
        case .green: return nil
        case .red where pair != nil: return outdated ? .outdated : .unreachable
        case .red: return contact(lastSeen, now: now)
        case .orange(let since): return since.map { .computerOffline($0) } ?? .neverConnected
        case .checking: return .checking
        case .waitingForStatus: return .waiting
        case .echo: return .echo
        case .yellow(let reason): return .unattended(reason)
        }
    }

    private static func contact(_ lastSeen: Date?, now: Date) -> InboxNotice {
        guard let lastSeen else { return .neverConnected }
        let minutes = Int(exactly: (now.timeIntervalSince(lastSeen) / 60).rounded())
        return minutes.map { .lastContact(minutes: max(1, $0)) } ?? .neverConnected
    }
}

#if os(iOS)
@MainActor
extension InboxNotice {
    var text: String {
        switch self {
        case .notPaired: L("Not paired")
        case .pending: L("Pending")
        case .revoked: L("Revoked")
        case .differentRelay: L("Different Wink Cloud")
        case .unreachable: L("Can’t reach Wink Cloud")
        case .outdated: L("Update the app to use Wink Cloud")
        case .neverConnected: L("Your computer has never connected")
        case .computerOffline(let date): L("Computer offline since \(statusDate(date))")
        case .lastContact(let minutes): L("No contact with your computer for \(Self.duration(minutes))")
        case .lastConnection(let date?): L("Last connection") + " · " + statusDate(date)
        case .lastConnection(nil): L("Not updated")
        case .checking: L("Checking…")
        case .waiting: L("Waiting for agent status")
        case .echo: L("Echo only")
        case .unattended(let reason?) where !reason.isEmpty: reason
        case .unattended: L("Your computer is connected, but \(Wink.agentName) is not listening")
        }
    }

    private static func duration(_ minutes: Int) -> String { "\(minutes) min" }
}
#endif
