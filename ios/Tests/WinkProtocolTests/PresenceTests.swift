import Foundation
import Testing

@testable import WinkProtocol

struct PresenceTests {
    private func ago(_ seconds: TimeInterval) -> Date { Date(timeIntervalSinceNow: -seconds) }

    @Test func theComputerCountsAsConnectedForThreeMinutes() {
        #expect(Presence(lastSeen: ago(100)).isConnected())
        #expect(!Presence(lastSeen: ago(200)).isConnected())
    }

    @Test func whoIsOnTheOtherSide() {
        #expect(Presence(lastSeen: ago(200), waiting: true).attention() == .offline)
        #expect(Presence(waiting: true, agentSeen: ago(4000)).attention() == .attended)
        #expect(Presence(waiting: false, agentSeen: ago(100)).attention() == .attended)
        #expect(Presence(waiting: false, agentSeen: ago(400)).attention() == .unattended)
        #expect(Presence(waiting: false).attention() == .unattended)
    }

    @Test func aComputerThatSaysNothingOfItsAgentCountsAsAttended() {
        #expect(Presence().attention() == .attended)
    }
}
