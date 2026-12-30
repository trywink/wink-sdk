#if os(iOS)
import Foundation

/// What the connections show at a moment: how it is, and what was last confirmed.
///
/// What was last confirmed stays until the network answers again, if it is of this Wink Cloud.
@available(iOS 26, *)
@MainActor
struct ConnectionSnapshot {
    let status: WinkConnectionStatus
    let now: Date
    /// The last light, while there is no newer one.
    let held: LastLight?
    /// The rest of what was last on the panel.
    let panel: LastPanel?
    /// Whether this device is linked, or was when the app was closed.
    let isLinked: Bool
    let deviceID: String?

    init(status: WinkConnectionStatus, now: Date) {
        let courier = Wink.courier
        let isOfThisCloud = status.pair == .enrolled || status.pair == .pending
        let isLinked = status.pair == .enrolled || (isOfThisCloud && courier.wasLinked)

        self.status = status
        self.now = now
        self.isLinked = isLinked
        held = isOfThisCloud ? courier.heldLight(now: now) : nil
        panel = isOfThisCloud ? courier.knownPanel : nil
        deviceID = status.deviceID ?? (isLinked ? courier.device : nil)
    }

    var canTestEcho: Bool { status.canTestEcho || held?.light == .echo }

    /// How long ago the computer's last signed signal arrived, in seconds.
    var signedSecondsAgo: Int? {
        if let seconds = status.signedSecondsAgo(at: now) { return seconds }
        guard held != nil, let signed = panel?.signed else { return nil }
        return max(0, Int(now.timeIntervalSince(signed)))
    }

    /// The channel and the device, when both are known.
    var identity: WinkConnectionStatus.Identity? {
        guard let channel = status.channel, let deviceID else { return nil }
        return WinkConnectionStatus.Identity(channel: channel, device: deviceID)
    }
}
#endif
