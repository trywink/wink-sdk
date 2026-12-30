import Foundation
import WinkProtocol

/// What a paired device keeps between launches, but its private keys, which are in ``RelayKeys``.
struct RelayState: Codable {
    static let file = "device.json"

    /// The limits that Wink Cloud last gave.
    var policy: RelayPolicy?

    // MARK: The pairing

    /// The address of Wink Cloud.
    let origin: String
    let channel: Data
    /// The identifier of this device's keys.
    let kid: String
    /// The computer's public keys, to check what it signs and to seal what it reads.
    let signing: Data
    let receiving: Data
    /// The devices that this one took the place of, whose private keys are still to be deleted.
    var retired: [String]?
    /// The request to enter the channel, until Wink Cloud answers it.
    var enrolment: Data?
    /// When Wink Cloud took this device, by its own clock.
    var pairedAt: Date?
    /// Whether the computer signed this device in, only to show the tools as soon as the app opens.
    var confirmedForUI: Bool?
    /// A block belongs to this pairing.
    ///
    /// A manual block waits for an explicit, successful authorization.
    var blockedUntil: Date?

    // MARK: What came

    /// The number of the last envelope that was kept.
    var after: UInt64 = 0
    /// The envelopes already opened, with the time of each, so that none is opened twice.
    var seen: [String: Date] = [:]
    /// The time of the latest one that was dropped from ``seen``: none as old as it is opened.
    var forgotten: Date?
    /// The time of the last presence that was taken.
    var presence: Date?
    var attendance: HostPresence.Attendance?
    var handles = RelayHandles()
    /// Whether the device was unpaired.
    var revoked = false

    // MARK: What went

    /// The instructions that Wink Cloud may have, each until it surely no longer remembers it.
    var handed: [String: Date] = [:]
    /// Those of them that were taken from the week's quota.
    var counted = Set<String>()

    // MARK: What waits

    /// Envelopes from the future by this device's clock, which are tried again later.
    var future: [Held] = []

    struct Held: Codable {
        let bytes: Data
        let arrival: Date
    }
}

// MARK: - What it allows

extension RelayState {
    /// Whether the app may show its tools before it connects, because the pairing was whole when it closed.
    ///
    /// A state from before ``confirmedForUI`` says it with what came.
    var canRestoreTools: Bool {
        !revoked && enrolment == nil && (confirmedForUI == true || presence != nil || after > 0)
    }

    /// Whether the computer has said lately who attends it.
    var hasRecentPresence: Bool {
        !revoked && presence != nil && attendance?.isRecent() == true
    }

    /// Whether the computer has said lately that it opens what Wink Transfer packs.
    var supportsWinkTransfer: Bool {
        hasRecentPresence && handles.winkTransfer == 1
    }
}
