import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor struct RoundTripTests {
    private let folder = testFolder.appendingPathComponent(UUID().uuidString)

    @Test func markerPrecedesFirstRefreshAndSurvivesEchoAndRestart() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let transport = TestTransport()
        let courier = Courier(folder: folder, transport: transport)
        let token = UUID()
        let text = "Wink test " + token.uuidString
        var firstMarkers: Set<String>?
        courier.activityChanged = { [weak courier] in
            if firstMarkers == nil { firstMarkers = courier?.roundTripIDs }
        }
        let id = try #require(courier.sendRoundTrip(token))
        #expect(firstMarkers == [id])
        let user = try #require(courier.send(text: text, attachments: []))
        await courier.refresh()
        let sent = await transport.sent
        let probe = try #require(sent.first { $0.instruction.id == id })
        #expect(probe.instruction.text == text)
        #expect(probe.files.isEmpty && probe.instruction.metadata == nil)
        #expect(sent.contains { $0.instruction.id == user })
        #expect(courier.take(.receipts([Receipt(id: id, state: .done, reply: "Echo " + text)])))
        let restarted = Courier(folder: folder)
        #expect(restarted.roundTripIDs == [id])
        #expect(restarted.roundTripID(for: token, original: id) == id)
        #expect(restarted.roundTripID(for: UUID(), original: id) == nil)
        #expect(restarted.record.instruction(user)?.text == text)
        #expect(restarted.record.wasReceived(id))
        let done = restarted.record.file(id, in: .done)
        #expect(try String(contentsOf: done, encoding: .utf8) == "Echo " + text)
    }

    @Test func clockCorrectionMovesProbeWithoutHidingOtherTasks() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let transport = TestTransport()
        await transport.answerNext([.newID(clockOffset: 900)])
        let courier = Courier(folder: folder, transport: transport)
        let token = UUID()
        let original = try #require(courier.sendRoundTrip(token))
        await courier.refresh()
        let restarted = Courier(folder: folder)
        let current = try #require(restarted.roundTripID(for: token, original: original))
        #expect(current != original)
        #expect(restarted.roundTripIDs == [current])
        #expect(restarted.record.instruction(current)?.text == "Wink test " + token.uuidString)
        #expect(restarted.take(.receipts([Receipt(id: current, state: .failed, reason: "Unavailable")])))
        #expect(restarted.roundTripIDs == [current])
    }

    @Test func markerWriteFailureDoesNotPublishAnUnmarkedProbe() throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let courier = Courier(folder: folder)
        try Data().write(to: folder.appendingPathComponent(".round-trips"))
        #expect(courier.sendRoundTrip(UUID()) == nil)
        #expect(try FileManager.default.contentsOfDirectory(atPath: courier.record.folder(of: .outbox).path).isEmpty)
        #expect(courier.send(text: "Wink test from a user", attachments: []) != nil)
    }
}
