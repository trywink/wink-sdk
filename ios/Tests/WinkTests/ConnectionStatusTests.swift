import Foundation
import Testing

@testable import Wink

@Suite struct ConnectionStatusTests {
    let now = Date(timeIntervalSince1970: 123_456_789)
    func snapshot(
        _ pair: Pairing? = .paired,
        age: Double = 4,
        matches: Bool = true,
        reached: Bool = true,
        connected: Bool? = true,
        attended: Bool = true,
        channel: String? = "abcd1234",
        device: String? = nil
    ) -> WinkConnectionStatus {
        let signal = HostPresence.Attendance(
            at: now.addingTimeInterval(-900),
            agent: attended ? "Codex" : "Echo",
            attended: attended,
            heard: now.addingTimeInterval(-age)
        )
        // The computer's connection ended and began again 10 seconds ago.
        var host = HostPresence(attendance: signal)
        host.take(connected: false, since: now.addingTimeInterval(-10), at: now.addingTimeInterval(-10))
        host.connected = connected
        return WinkConnectionStatus(
            channel: channel,
            matches: matches,
            pairing: pair,
            reached: reached,
            host: host,
            now: now,
            deviceID: device
        )
    }
    @Test func compactMarkRoutesOnlyUnlinkedRelayDevicesToConnections() {
        #expect(!WinkConnectionStatus.needsConnections(nil))
        #expect(!WinkConnectionStatus.needsConnections(snapshot(reached: false).pair))
        #expect(!WinkConnectionStatus.needsConnections(snapshot().pair))
        #expect(WinkConnectionStatus.needsConnections(snapshot(channel: nil).pair))
        #expect(WinkConnectionStatus.needsConnections(snapshot(.unpaired).pair))
        #expect(WinkConnectionStatus.needsConnections(snapshot(.revoked).pair))
        #expect(WinkConnectionStatus.needsConnections(snapshot(matches: false).pair))
    }

    @Test func restoringToolsNeverOverridesRevocationOrChangesPairing() {
        let pending = snapshot(.unpaired, reached: false)
        #expect(WinkConnectionStatus.needsConnections(pending.pair))
        #expect(!WinkConnectionStatus.needsConnections(pending.pair, restoringOffline: true))
        #expect(!pending.verified)
        #expect(pending.deviceID == nil)
        for pair: WinkConnectionStatus.Pair in [.missing, .revoked, .otherRelay] {
            #expect(WinkConnectionStatus.needsConnections(pair, restoringOffline: true))
        }
    }

    @Test func codeEntryIsAvailableAfterRevocation() {
        #expect(snapshot(channel: nil).canRequestPairing)
        #expect(snapshot(.revoked).canRequestPairing)
        #expect(!snapshot(.paired).canRequestPairing)
        #expect(!snapshot(.unpaired).canRequestPairing)
        // The app now points to another Wink Cloud: what it was paired with cannot serve it.
        for pair: Pairing in [.paired, .unpaired, .revoked] { #expect(snapshot(pair, matches: false).canRequestPairing) }
    }

    @Test func cloudRequiresBothAnEnrolledRelayAndASuccessfulCheck() {
        #expect(snapshot(channel: nil).cloudState(checking: true, reachable: nil) == .notPaired)
        #expect(snapshot(channel: nil).cloudState(checking: false, reachable: true) == .notPaired)
        #expect(snapshot(.revoked).cloudState(checking: false, reachable: true) == .revoked)
        #expect(snapshot(channel: nil).cloudState(checking: false, reachable: false) == .offline)
        #expect(snapshot(.unpaired).cloudState(checking: false, reachable: true) == .pending)
        #expect(snapshot(matches: false).cloudState(checking: false, reachable: true) == .differentRelay)
        #expect(snapshot(reached: false).cloudState(checking: false, reachable: true) == .offline)
        #expect(snapshot().cloudState(checking: false, reachable: false) == .offline)
        #expect(snapshot().cloudState(checking: false, reachable: nil) == .offline)
        #expect(snapshot(connected: false).cloudState(checking: false, reachable: true) == .connected)
    }

    /// What was confirmed stays on the screen until a check answers.
    @Test func aCheckOnItsWayChangesNothing() {
        // Opened with the connection made, or asked again: connected all along.
        #expect(snapshot().cloudState(checking: true, reachable: nil) == .connected)
        #expect(snapshot().cloudState(checking: true, reachable: true) == .connected)
        // An app just opened, which Wink Cloud confirmed before.
        for pair: Pairing in [.paired, .unpaired] {
            #expect(snapshot(pair, reached: false).cloudState(checking: true, undecided: true, known: true, reachable: nil) == .connected)
            #expect(snapshot(pair, reached: false).cloudState(checking: true, undecided: true, reachable: nil) == .connecting)
        }
        // Opened when the connection had already failed: the check has to answer before it says anything else.
        #expect(snapshot(reached: false).cloudState(checking: true, reachable: nil) == .offline)
        #expect(snapshot(.unpaired).cloudState(checking: true, known: true, reachable: nil) == .pending)
        #expect(snapshot(.unpaired).cloudState(checking: true, known: true, restored: true, reachable: nil) == .offline)
        // A failure stays too, until the next answer; and a connection that fails is said.
        #expect(snapshot().cloudState(checking: true, reachable: false) == .offline)
        #expect(snapshot(reached: false).cloudState(checking: true, known: true, reachable: true) == .offline)
        // Not linked is known from the first moment.
        #expect(snapshot(.revoked).cloudState(checking: true, undecided: true, known: true, reachable: nil) == .revoked)
        #expect(snapshot(matches: false).cloudState(checking: true, reachable: nil) == .differentRelay)
    }

    @Test func verifiedOnlyWhenCurrent() {
        #expect(snapshot().verified)
        #expect(snapshot().attended)
        #expect(!snapshot(age: 60).verified)
        #expect(!snapshot(age: 12).verified)
        #expect(!snapshot(age: -2).verified)
        #expect(!snapshot(connected: false).verified)
        #expect(!snapshot(connected: nil).verified)
        #expect(!snapshot(reached: false).attended)
        #expect(!snapshot(.revoked).verified)
        #expect(!snapshot(.unpaired).verified)
        #expect(!snapshot(channel: nil).verified)
        #expect(snapshot(matches: false).channel == nil)
        #expect(snapshot(matches: false).lastSigned == nil)
        #expect(snapshot(attended: false).verified)
        #expect(!snapshot(attended: false).attended)
        #expect(snapshot(attended: false).agent == "Echo")
    }
    @Test func diagnosticsRequireTheSameEnrolledDeviceAndChannel() {
        let echo = snapshot(attended: false, device: "phone")
        #expect(echo.canTestEcho)
        #expect(echo.identity != snapshot(channel: "other", device: "phone").identity)
        #expect(echo.identity != snapshot(device: "tablet").identity)
        #expect(!snapshot(attended: false).canTestEcho)
        #expect(!snapshot(age: 60, attended: false, device: "phone").canTestEcho)
        #expect(!snapshot(device: "phone").canTestEcho)
        #expect(snapshot(.revoked, device: "phone").identity == nil)
        #expect(snapshot(.unpaired, device: "phone").identity == nil)
    }

    @Test func signedSignalHidesFutureTimesAndKeepsStaleHistory() {
        #expect(snapshot(age: -0.1).signedSecondsAgo(at: now) == nil)
        #expect(snapshot(age: 0).signedSecondsAgo(at: now) == 0)
        #expect(snapshot(age: 59.9).signedSecondsAgo(at: now) == 59)
        #expect(snapshot(age: 60).signedSecondsAgo(at: now) == 60)
        #expect(snapshot(.revoked).signedSecondsAgo(at: now) == nil)
        #expect(snapshot(.unpaired).signedSecondsAgo(at: now) == nil)
    }

    @Test func noSignedSignal() {
        let snapshot = WinkConnectionStatus(
            channel: "test",
            matches: true,
            pairing: .paired,
            reached: true,
            host: .init(connected: true),
            now: now
        )
        #expect(!snapshot.verified)
        #expect(snapshot.agent == nil)
    }
}
