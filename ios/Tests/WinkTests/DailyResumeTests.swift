import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor struct DailyResumeTests {

    @Test(arguments: [false, true])
    func fivePendingResumeOnReturnOrColdLaunch(restart: Bool) async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let midnight = try #require(ISO8601DateFormatter().date(from: "2026-12-20T00:00:00Z"))
        var now = midnight.addingTimeInterval(-1200)
        courier.retryNow = { now }
        await courier.setDeliveryActive(true)
        await transport.answer(.refused(.init(.overCap, code: "over_cap", retryAt: midnight, cap: .day)))
        let image = path.appendingPathComponent("capture.png")
        try Data([1, 2, 3]).write(to: image)
        let ids = try (1...5).map { i in
            try #require(courier.send(text: "pending \(i)", attachments: i == 1 ? [image] : []))
        }
        await courier.refresh()
        #expect(await transport.sent.count == 5)
        for id in ids { #expect(courier.notice(id, now: now) == .limit(.day, retryAt: midnight)) }
        await courier.setDeliveryActive(false)
        // What it still had to do comes late on a loaded machine: for it, the day never ends.
        if restart { courier.retryNow = { midnight.addingTimeInterval(-1200) } }
        await transport.answer(.accepted())
        let restored = restart ? Courier(folder: path, transport: transport) : courier
        restored.retryNow = { now }
        now = midnight.addingTimeInterval(-1)
        await restored.setDeliveryActive(true)
        #expect(await transport.sent.count == 5)
        await restored.setDeliveryActive(false)
        if restart { restored.retryNow = { midnight.addingTimeInterval(-1200) } }
        now = midnight
        let active = restart ? Courier(folder: path, transport: transport) : restored
        active.retryNow = { now }
        await active.setDeliveryActive(true)
        let attempts = await transport.sent
        #expect(attempts.count == 10)
        for id in ids {
            let deliveries = attempts.filter { $0.instruction.id == id }
            #expect(deliveries.count == 2 && deliveries.first == deliveries.last)
            #expect(active.notice(id, now: now) == nil)
            #expect(active.activity(id) == .awaitingHost)
        }
        await active.setDeliveryActive(true)
        #expect(await transport.sent.count == 10)
        await active.setDeliveryActive(false)
    }

    @Test func foregroundWakeNeedsNoOverlayPoll() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        var now = Date()
        courier.retryNow = { now }
        let deadline = now.addingTimeInterval(0.05)
        await transport.answer(.refused(.init(.overCap, code: "over_cap", retryAt: deadline, cap: .day)))
        await courier.setDeliveryActive(true)
        for n in 1...5 { _ = try #require(courier.send(text: "waiting \(n)", attachments: [])) }
        await courier.refresh()
        #expect(await transport.sent.count == 5)
        await transport.answer(.accepted())
        now = deadline.addingTimeInterval(1)
        try await eventually { await transport.sent.count >= 10 }
        #expect(await transport.sent.count == 10)
        await courier.setDeliveryActive(false)
    }
}

extension DailyResumeTests {
    @Test func restartWaitsForEnrollmentBeforeSendingTheFiveDueItems() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let deadline = Date(timeIntervalSince1970: ceil(Date().timeIntervalSince1970) + 1200)
        await transport.answer(.refused(.init(.overCap, code: "over_cap", retryAt: deadline, cap: .day)))
        for n in 1...5 { _ = try #require(courier.send(text: "pending \(n)", attachments: [])) }
        await courier.refresh()
        await transport.answer(.accepted())
        let restored = Courier(folder: path, transport: transport)
        restored.retryNow = { deadline }
        _ = restored.take(.pairing(.unpaired))
        await restored.setDeliveryActive(true)
        #expect(await transport.sent.count == 5)
        #expect(await transport.push(.pairing(.paired)))
        #expect(restored.pairing == .paired)
        try await eventually { await transport.sent.count >= 10 }
        let all = await transport.sent
        #expect(all.count == 10)
        #expect(Set(all.map { $0.instruction.id }).count == 5)
        await restored.setDeliveryActive(false)
    }
}

extension DailyResumeTests {
    @Test func earlierRepliesAndAnEditFollowTheAcceptedOriginalInOneRound() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: path) }
        let prefix = String(WinkProtocol.makeID().dropLast(4))
        let parent = Instruction(id: prefix + "ffff", text: "original")
        let children = ["0001", "0002"].map {
            Instruction(id: prefix + $0, kind: .message, text: $0, thread: parent.id)
        }
        let roots = ["0003", "0004"].map { Instruction(id: prefix + $0, text: $0) }
        for item in [parent] + roots + children {
            let folder = path.appendingPathComponent(Layout.outbox).appendingPathComponent(item.id)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try WinkProtocol.encoder().encode(item).write(to: folder.appendingPathComponent(Layout.manifest))
        }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let deadline = Date(timeIntervalSince1970: ceil(Date().timeIntervalSince1970) + 1200)
        await transport.answer(.refused(.init(.overCap, code: "over_cap", retryAt: deadline, cap: .day)))
        await courier.refresh()
        #expect(await transport.started.count == 3)
        #expect(courier.rewrite(parent.id, text: "changed", replacing: nil))
        await transport.answer(.accepted())
        let restored = Courier(folder: path, transport: transport)
        restored.retryNow = { deadline }
        await restored.setDeliveryActive(true)
        let attempted = await transport.sent.map { $0.instruction }
        #expect(attempted.count == 8)
        let expected = roots + [parent] + children
        #expect(attempted.suffix(5).map { $0.id } == expected.map { $0.id })
        #expect(attempted.suffix(5).map { $0.text } == expected.map { $0.text })
        #expect(await transport.edits.map { $0.instruction.text } == ["changed"])
        await restored.refresh()
        #expect(await transport.started.count == 8)
        #expect(await transport.edits.count == 1)
        await restored.setDeliveryActive(false)
    }

    @Test func reconnectAfterDeadlineRetriesOncePerNewConnection() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let deadline = Date(timeIntervalSince1970: ceil(Date().timeIntervalSince1970) + 1200)
        await transport.answer(.refused(.init(.overCap, code: "over_cap", retryAt: deadline, cap: .day)))
        let id = try #require(courier.send(text: "waiting", attachments: []))
        await courier.refresh()
        await transport.push(.pairing(.paired))
        await transport.push(.link(.init(reached: false)))
        await transport.answer(.unreachable)
        await transport.reachable(false)
        courier.retryNow = { deadline }
        await courier.setDeliveryActive(true)
        #expect(await transport.started == [id, id])
        await transport.reachable(true)
        for _ in 0..<4 { await transport.push(.link(.init(reached: true))) }
        try await eventually { await transport.started.count >= 3 }
        try await Task.sleep(for: .milliseconds(80))
        #expect(await transport.started == [id, id, id])
        await transport.push(.link(.init(reached: false)))
        await transport.answer(.accepted())
        await transport.push(.link(.init(reached: true)))
        try await eventually { courier.activity(id) == .awaitingHost }
        #expect(courier.activity(id) == .awaitingHost)
        #expect(await transport.started == [id, id, id, id])
        await courier.setDeliveryActive(false)
    }
}
