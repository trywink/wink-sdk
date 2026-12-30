import Foundation
import WinkProtocol

/// What the other side says.
enum Inbound: Sendable, Equatable {
    /// The latest receipts of what was sent from here. The same one may come more than once, and never an older one after a newer.
    case receipts([Receipt])
    /// Entries of the conversations. The same one may come more than once.
    case entries([ThreadEntry])
    /// The computer's presence.
    case presence(Presence)
    /// Whether this device reaches the other side.
    case link(Link)
    /// What the light shows of the computer.
    case host(HostPresence)
    /// Whether this device is paired with the computer.
    case pairing(Pairing)
    case resting
    case usage(WeeklyUsage?)
    case aliases(DeviceAliases)
    case blocked(Date?)
}

/// Whether this device reaches the other side: its last request was answered or the socket synced.
///
/// Only the device knows it.
struct Link: Sendable, Equatable {
    var reached: Bool
    /// Since when it is so.
    var since: Date = Date()
    /// Whether it was cut and the attempt that says if it is lost has not ended.
    var trying = false
    /// Whether Wink Cloud no longer takes a version as old as this one.
    var outdated = false
}

/// Whether this device is paired with the computer.
///
/// While it is not, what is sent waits.
enum Pairing: String, Sendable, Equatable {
    case unpaired, paired, revoked
}
