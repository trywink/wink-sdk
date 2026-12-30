#if os(iOS)
import Foundation

// MARK: - Where it connects

extension Wink {
    /// The address of the Wink Cloud that this app uses.
    static var cloudAddress = cloudAddress(named: Bundle.main.infoDictionary)

    /// Returns the address of Wink Cloud, or that of the server that an app names in `WinkCloudURL`.
    static func cloudAddress(named info: [String: Any]?) -> String {
        guard let ownAddress = info?["WinkCloudURL"] as? String, !ownAddress.isEmpty else { return "https://cloud.trywink.dev" }
        return ownAddress
    }

    /// The page with the plans of Wink Cloud.
    static let plansPage = URL(string: "https://trywink.dev/")
}

// MARK: - How it is

extension Wink {
    /// How this device is paired, or nil when it needs no pairing, as with a folder of the computer.
    static var inboxPair: WinkConnectionStatus.Pair? {
        guard #available(iOS 26, *) else { return nil }
        guard courier.relay != nil else {
            let isMissing = courier.transport == nil && !cloudAddress.isEmpty
            return isMissing ? .missing : nil
        }
        return connectionStatus(relay: cloudAddress)?.pair ?? .missing
    }

    /// How to show the pairing.
    ///
    /// One that was there when the app was closed still is, until Wink Cloud says otherwise.
    static var shownPair: WinkConnectionStatus.Pair? {
        let pair = inboxPair
        return pair == .pending && courier.isRestoring ? .enrolled : pair
    }

    /// Whether something can be sent now.
    ///
    /// While the connection is checked, it is as it was the last time that it was confirmed, so that the buttons do not change before
    /// there is an answer. What is sent meanwhile waits on this device.
    static var canSend: Bool {
        guard let pair = inboxPair else { return true }
        if courier.resting, shownPair == .enrolled { return !courier.networkDown }
        if courier.isUndecided, shownPair == .enrolled, let light = courier.knownLight { return light.reachesComputer }
        return pair == .enrolled && courier.link?.reached != false && courier.host.connected != false
    }

    /// Whether nothing can be sent, and it is for sure.
    ///
    /// Before the first answer it is not, and there is no alarm.
    static var isOffline: Bool {
        let isForSure = !courier.isUndecided || courier.knownLight != nil
        return !canSend && isForSure
    }

    /// A conversation on a linked device can keep its replies during an outage.
    static var canQueueReply: Bool {
        isOffline && shownPair == .enrolled && courier.link?.outdated != true
    }

    static var canReply: Bool { canSend || canQueueReply }

    /// Does something that needs the connection, or shows the connections when there is none.
    static func performIfConnected(_ action: () -> Void) {
        if isOffline {
            if #available(iOS 26, *) { showConnections() }
        } else if canSend {
            action()
        }
    }

    /// Returns what is left of the week in Wink Cloud, while this device is paired with it.
    static func weekLeft(heard: WeeklyUsage?) -> WeeklyUsage? {
        shownPair == .enrolled ? courier.weekLeft(heard: heard) : nil
    }
}
#endif
