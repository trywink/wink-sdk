import Foundation
import Testing

@testable import Wink

struct QueueConnectionTests {
    @Test func pairingNoticeTakesPrecedenceOverTransportStatus() {
        #expect(InboxNotice.current(pair: .missing, light: .red) == .notPaired)
        #expect(InboxNotice.current(pair: .pending, light: .red) == .pending)
        #expect(InboxNotice.current(pair: .revoked, light: .green) == .revoked)
        #expect(InboxNotice.current(pair: .otherRelay, light: .green) == .differentRelay)
        #expect(InboxNotice.current(pair: .enrolled, light: .green) == nil)
    }

    @Test func aRestingInboxShowsTheLastCheckOnlyForItsOwnPairing() {
        let when = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(InboxNotice.current(pair: .enrolled, light: .green, resting: true, checked: when) == .lastConnection(when))
        #expect(InboxNotice.current(pair: .enrolled, light: .checking, resting: true) == .lastConnection(nil))
        #expect(InboxNotice.current(pair: .otherRelay, light: .green, resting: true, checked: when) == .differentRelay)
        #expect(InboxNotice.current(pair: .revoked, light: .green, resting: true, checked: when) == .revoked)
    }

    @Test func inboxDistinguishesDeliveryHopsAndLocalPresence() {
        let now = Date()
        #expect(InboxNotice.current(pair: .enrolled, light: .red) == .unreachable)
        #expect(InboxNotice.current(pair: .enrolled, light: .orange(since: nil)) == .neverConnected)
        #expect(InboxNotice.current(pair: .enrolled, light: .orange(since: now)) == .computerOffline(now))
        #expect(InboxNotice.current(pair: .enrolled, light: .waitingForStatus) == .waiting)
        #expect(InboxNotice.current(pair: .enrolled, light: .echo) == .echo)
        #expect(InboxNotice.current(pair: .enrolled, light: .yellow(reason: "Paused")) == .unattended("Paused"))
        #expect(InboxNotice.current(pair: nil, light: .red) == .neverConnected)
        #expect(InboxNotice.current(pair: nil, light: .red, lastSeen: now, now: now) == .lastContact(minutes: 1))
        #expect(InboxNotice.current(pair: nil, light: .red, lastSeen: now.addingTimeInterval(-100), now: now) == .lastContact(minutes: 2))
    }

    @Test func unavailableServicesDoNotImplyDownstreamOutages() {
        let red = ChannelLight.red.path
        #expect(red.relay == .offline)
        #expect(red.computer == .unknown)
        #expect(red.agent == .unknown)
        let orange = ChannelLight.orange(since: nil).path
        #expect(orange.relay == .online)
        #expect(orange.computer == .offline)
        #expect(orange.agent == .unknown)
    }

    /// `clock`: how far the computer's clock is from this device's.
    @Test(arguments: [-600.0, 0, 600]) func inboxAndConnectionsExpireTheSameSignalWithoutAnotherEvent(clock: TimeInterval) {
        let heard = Date(timeIntervalSince1970: 1_800_000_000)
        let relay = Link(reached: true)
        var host = HostPresence(attendance: .init(at: heard.addingTimeInterval(clock), attended: true, heard: heard))
        host.take(connected: true, since: heard, at: heard)
        for age in [-1, 0, 86_399, 86_400, 86_401] {
            let now = heard.addingTimeInterval(TimeInterval(age))
            let light = ChannelLight(link: relay, host: host, now: now)
            let status = WinkConnectionStatus(
                channel: "test",
                matches: true,
                pairing: .paired,
                reached: true,
                host: host,
                now: now
            )
            let fresh = age == 0 || age == 86_399
            #expect(status.verified == fresh)
            #expect(light == (fresh ? .green : .waitingForStatus))
            #expect(light.path.computer == .online)
            #expect(InboxNotice.current(pair: .enrolled, light: light) == (fresh ? nil : .waiting))
        }
    }

    @Test func connectedComputerWaitsForItsOwnSignedStatus() {
        let since = Date()
        let relay = Link(reached: true)
        var host = HostPresence()
        host.take(connected: true, since: since.addingTimeInterval(-900), at: since.addingTimeInterval(-20))
        #expect(ChannelLight(link: relay, host: host).path.agent == .checking)
        host.attendance = .init(at: since, attended: true, heard: since.addingTimeInterval(-15))
        #expect(ChannelLight(link: relay, host: host) == .green)
        // It went and came back: what it said before is not of this connection, whatever its clock says.
        var seen = host
        seen.take(connected: false, since: since, at: since)
        seen.take(connected: true, since: since, at: since)
        #expect(ChannelLight(link: relay, host: seen) == .waitingForStatus)
        // The same, with this device away meanwhile: only the new connection is told.
        host.take(connected: true, since: since, at: since)
        #expect(ChannelLight(link: relay, host: host) == .waitingForStatus)
        // The new connection's own signal may come a moment before the word of it.
        host.attendance = .init(at: since.addingTimeInterval(-600), attended: true, heard: since.addingTimeInterval(-1))
        #expect(ChannelLight(link: relay, host: host) == .green)
        // The same connection told again changes nothing.
        host.take(connected: true, since: since, at: since.addingTimeInterval(30))
        #expect(ChannelLight(link: relay, host: host) == .green)
        host.attendance = .init(at: since, agent: "Other", attended: false, reason: "No agent")
        let idle = ChannelLight(link: relay, host: host)
        #expect(idle == .yellow(reason: "No agent"))
        #expect(idle.path.relay == .online)
        #expect(idle.path.computer == .online)
        #expect(idle.path.agent == .unavailable)
        host.attendance = .init(at: since, agent: "Echo", attended: false, reason: "No agent")
        let echo = ChannelLight(link: relay, host: host)
        #expect(echo == .echo)
        #expect(echo.path.agent == .echo)
        #expect(echo.path.computer == .online)
        #expect(echo.showsLamp(for: .received))
        host.attendance = .init(at: since, attended: true)
        #expect(ChannelLight(link: relay, host: host).path.agent == .ready)
    }
}

@Test func connectionPanelShowsIDOnlyForThisPairedChannel() {
    let id = String(repeating: "a", count: 32)
    func status(_ pair: Pairing?, matches: Bool = true, channel: String? = "demo") -> WinkConnectionStatus {
        .init(channel: channel, matches: matches, pairing: pair, reached: false, host: .init(), now: .now, deviceID: id)
    }
    #expect(status(.paired).deviceID == id)
    #expect(status(.unpaired).deviceID == nil)
    #expect(status(.revoked).deviceID == nil)
    #expect(status(.paired, matches: false).deviceID == nil)
    #expect(status(.paired, channel: nil).deviceID == nil)
    #expect(status(nil).deviceID == nil)
}

#if os(iOS)
@Suite(.sharesWink) @MainActor struct QueueWordsTests {
    /// The same sentences as the web's `status.js`.
    @Test(arguments: [
        (ChannelLight.red, "Offline", "Unknown", "Unknown"),
        (.checking, "Unknown", "Unknown", "Unknown"),
        (.orange(since: nil), "Online", "Offline", "Unknown"),
        (.waitingForStatus, "Online", "Online", "Checking"),
        (.echo, "Online", "Online", "Echo only"),
        (.yellow(reason: "All agents busy"), "Online", "Online", "Inactive"),
        (.green, "Online", "Online", "Ready"),
    ])
    func theThreeStatesAreSaidOneByOne(light: ChannelLight, relay: String, computer: String, agent: String) {
        // An app that uses no Wink Cloud is never unpaired.
        let named = Wink.cloudAddress
        defer { Wink.cloudAddress = named }
        Wink.cloudAddress = ""
        let last = InboxNotice.lastConnection(Date(timeIntervalSince1970: 1_800_000_000))
        let resting = QueueConnection(light: light, isCompact: false, quota: nil, lastCheck: last)
        #expect(resting.isResting)
        #expect(resting.spoken.hasPrefix(last.text))
        let said = QueueConnection(light: light, isCompact: false, quota: nil).spoken
        #expect(resting.spoken.hasSuffix(said))
        #expect(said == "This device ↔ Wink Cloud, \(relay). Computer, \(computer). Agent, \(agent).")
    }

    /// The same words as the web's `queue-media.js`.
    @Test(arguments: [
        (1410, "24 hr ago"), (151, "3 hr ago"), (150, "2 hr ago"), (125, "2 hr ago"), (60, "1 hr ago"),
        (59.9, "59 min ago"), (1, "1 min ago"), (0.7, "just now"),
    ])
    func aSpanHasOneUnit(minutes: Double, words: String) {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(ago(now.addingTimeInterval(-minutes * 60), now: now) == words)
    }
}
#endif
