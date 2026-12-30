import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor struct AutoDeliveryTests {
    @Test func aReplyWaitsOnThisDeviceUntilTheConnectionReturns() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        await courier.setDeliveryActive(true)
        courier.take(.pairing(.paired))
        courier.take(.link(Link(reached: true)))
        courier.take(.host(HostPresence(connected: true)))
        let root = try #require(courier.send(text: "Task", attachments: []))
        await courier.refresh()
        courier.take(.receipts([Receipt(id: root, state: .working, step: "Reading")]))
        courier.take(.link(Link(reached: false)))
        courier.take(.host(HostPresence(connected: false)))
        let reply = try #require(courier.send(text: "More", attachments: [], thread: root))
        await courier.refresh()
        #expect(await transport.started == [root])
        #expect(courier.activity(reply) == nil)
        #expect(Courier(folder: path).record.instruction(reply)?.thread == root)
        courier.take(.link(Link(reached: true)))
        await courier.refresh()
        #expect(await transport.started == [root])
        courier.take(.host(HostPresence(connected: true)))
        try await eventually { courier.activity(reply) == .awaitingHost }
        await courier.refresh()
        #expect(await transport.started == [root, reply])
        #expect(await transport.sent.last?.instruction.thread == root)
        await courier.setDeliveryActive(false)
    }

    @Test(arguments: [true, false])
    func aCachedHostCannotReleaseRepliesAfterRestOrACut(rest: Bool) async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        await courier.setDeliveryActive(true)
        courier.take(.pairing(.paired))
        courier.take(.link(Link(reached: true)))
        courier.take(.host(HostPresence(connected: true)))
        let root = try #require(courier.send(text: "Task", attachments: []))
        await courier.refresh()
        courier.take(.receipts([Receipt(id: root, state: .done)]))
        courier.take(rest ? .resting : .link(Link(reached: false)))
        let reply = try #require(courier.send(text: "More", attachments: [], thread: root))
        courier.take(.link(Link(reached: true)))
        await courier.refresh()
        #expect(await transport.started == [root])
        courier.take(.host(HostPresence(connected: false)))
        await courier.refresh()
        #expect(await transport.started == [root])
        courier.take(.host(HostPresence(connected: true)))
        try await eventually { courier.activity(reply) == .awaitingHost }
        await courier.refresh()
        #expect(await transport.started == [root, reply])
        await courier.setDeliveryActive(false)
    }

    @Test(arguments: [-900.0, 0, 900])
    func queuedRepliesSurviveRestartInOrderAndRespectTheRelayPace(offset: TimeInterval) async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        courier.take(.pairing(.paired))
        courier.take(.link(Link(reached: true)))
        courier.take(.host(HostPresence(connected: true)))
        let root = try #require(courier.send(text: "Task", attachments: []))
        await courier.refresh()
        courier.take(.receipts([Receipt(id: root, state: .working)]))
        courier.take(.link(Link(reached: false)))
        let ids = try (1...10).map { number in
            try #require(courier.send(text: "Reply \(number)", attachments: [], thread: root))
        }
        await courier.refresh()
        let reopened = Courier(folder: path, transport: transport)
        var now = Date(timeIntervalSince1970: Date().timeIntervalSince1970.rounded(.up))
        reopened.retryNow = { now }
        reopened.clockOffset = offset
        reopened.take(.pairing(.paired))
        reopened.take(.link(Link(reached: true)))
        await reopened.refresh()
        #expect(await transport.started == [root])
        reopened.take(.host(HostPresence(connected: true)))
        let until = now.addingTimeInterval(3)
        await transport.answerNext([.refused(Refusal(.other, code: "rate_limited", retryAt: until.addingTimeInterval(offset)))])
        await reopened.refresh()
        now = now.addingTimeInterval(2)
        await reopened.refresh()
        #expect(await transport.started == [root, ids[0]])
        // Restart in the middle of the hold with the relay clock correction forgotten.
        let again = Courier(folder: path, transport: transport)
        again.retryNow = { now }
        again.take(.pairing(.paired))
        again.take(.link(Link(reached: true)))
        again.take(.host(HostPresence(connected: true)))
        await again.refresh()
        #expect(await transport.started == [root, ids[0]])
        now = until
        for index in ids.indices {
            await again.refresh()
            await again.refresh()
            let actual = await transport.started
            #expect(actual == [root, ids[0]] + ids.prefix(index + 1))
            now = now.addingTimeInterval(1.1)
        }
    }

    @Test func arrivingDuringUploadDrainsWithoutAnotherTap() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let upload = await transport.pauseNextSend()
        let first = try #require(courier.send(text: "first", attachments: []))
        #expect(courier.activity(first) == .sending)
        try await eventually { await !transport.started.isEmpty }
        #expect(await transport.started == [first])
        let second = try #require(courier.send(text: "second", attachments: []))
        #expect(courier.activity(second) == .sending)
        upload.finish()
        try await eventually { courier.activity(second) == .awaitingHost }
        #expect(await transport.started == [first, second])
        #expect(courier.activity(first) == .awaitingHost)
        #expect(Courier(folder: path).activity(second) == .awaitingHost)
        courier.take(.receipts([Receipt(id: first, state: .received)]))
        #expect(courier.activity(first) == nil)
    }

    @Test func unreachableReturnsToQueueUntilNextAutomaticPoll() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        await transport.answerNext([.unreachable])
        let id = try #require(courier.send(text: "message", attachments: []))
        try await eventually { courier.activity(id) == nil }
        #expect(courier.activity(id) == nil)
        #expect(await transport.started == [id])
        await courier.refresh()
        await courier.refresh()
        #expect(courier.activity(id) == .awaitingHost)
        #expect(await transport.started == [id, id])
    }

    @Test func staleVideoRetriesWithoutHoldingOtherDraftsOrOpeningQueue() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        await courier.setDeliveryActive(true)
        // Its clock stands still: however long this takes, nothing is due until the test says so.
        var now = Date()
        courier.retryNow = { now }
        let retry = now.addingTimeInterval(0.05)
        await transport.answerNext([.refused(.init(.other, code: Refusal.Code.waitingForVideoPresence, retryAt: retry))])
        let first = try #require(courier.send(text: "clip", attachments: []))
        await courier.refresh()
        #expect(courier.notice(first) == nil)
        let second = try #require(courier.send(text: "other", attachments: []))
        await courier.refresh()
        #expect(await transport.started == [first, second])
        await courier.setDeliveryActive(false)
        await courier.setDeliveryActive(true)
        #expect(await transport.started == [first, second])
        now = retry.addingTimeInterval(1)
        try await eventually { courier.activity(first) == .awaitingHost }
        #expect(await transport.started == [first, second, first])
        #expect(courier.activity(first) == .awaitingHost)
        await courier.setDeliveryActive(false)
    }
}
