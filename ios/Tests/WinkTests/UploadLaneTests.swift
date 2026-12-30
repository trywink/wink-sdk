import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// A video on its way up holds nothing but its own conversation.
@Suite @MainActor struct UploadLaneTests {
    private let root = testFolder.appendingPathComponent(UUID().uuidString)

    private func bench() throws -> (TestTransport, Courier, URL) {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let video = root.appendingPathComponent("clip.mp4")
        try Data([1, 2, 3]).write(to: video)
        let transport = TestTransport()
        return (transport, Courier(folder: root.appendingPathComponent("queue"), transport: transport), video)
    }

    @Test func textsAndCancellationsGoWhileAVideoIsGoing() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let (transport, courier, video) = try bench()
        let working = try #require(courier.send(text: "At work", attachments: []))
        await courier.refresh()
        await transport.push(.receipts([Receipt(id: working, state: .working)]))
        let held = await transport.pauseNextSend()
        let clip = try #require(courier.send(text: "With a video", attachments: [video]))
        try await eventually { await transport.started.contains(clip) }

        let text = try #require(courier.send(text: "Only text", attachments: []))
        courier.cancel(try #require(courier.record.instruction(working)))
        try await eventually { await transport.sent.count == 3 }
        let sent = await transport.sent.map(\.instruction)
        #expect(sent.contains { $0.id == text })
        #expect(sent.contains { $0.kind == .cancellation && $0.refersTo == working })
        #expect(!sent.contains { $0.id == clip })
        #expect(courier.activity(clip) == .sending)

        held.finish()
        try await eventually { courier.record.contains(clip, in: .sent) }
    }

    @Test func aConversationKeepsItsOrderAroundAnUpload() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let (transport, courier, video) = try bench()
        let task = try #require(courier.send(text: "Task", attachments: []))
        await courier.refresh()
        let held = await transport.pauseNextSend()
        let first = try #require(courier.send(text: "First, with a video", attachments: [video], thread: task))
        try await eventually { await transport.started.contains(first) }
        let second = try #require(courier.send(text: "Second", attachments: [], thread: task))
        let elsewhere = try #require(courier.send(text: "Another task", attachments: []))
        try await eventually { courier.record.contains(elsewhere, in: .sent) }
        #expect(!courier.record.contains(second, in: .sent))
        held.finish()
        await courier.refresh()
        #expect(await transport.sent.map(\.instruction.id) == [task, elsewhere, first, second])
    }

    @Test func filesGoOneAtATimeAndAllInOneRefresh() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let (transport, courier, video) = try bench()
        let held = await transport.pauseNextSend()
        let clips = (0..<3).compactMap { courier.send(text: "\($0)", attachments: [video]) }
        try await eventually { await !transport.started.isEmpty }
        try await eventually { clips.allSatisfy { courier.activity($0) == .sending } }
        #expect(await transport.started.count == 1)
        held.finish()
        await courier.refresh()
        #expect(await transport.sent.count == 3)
        #expect(clips.allSatisfy { courier.record.contains($0, in: .sent) })
    }

    /// Its DELETE never races its POST, and nothing else waits for it.
    @Test func aVideoTakenBackWhileItGoesIsWithdrawnAfterItsAnswer() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let (transport, courier, video) = try bench()
        let held = await transport.pauseNextSend()
        let clip = try #require(courier.send(text: "With a video", attachments: [video]))
        try await eventually { await transport.started.contains(clip) }
        courier.withdraw(clip)
        let text = try #require(courier.send(text: "Only text", attachments: []))
        try await eventually { courier.record.contains(text, in: .sent) }
        #expect(await transport.withdrawals.isEmpty)
        held.finish()
        await courier.refresh()
        #expect(await transport.withdrawals == [clip])
        #expect(courier.record.contains(clip, in: .ended))
    }

    @Test func anUnreachableUploadIsTriedOnceEachRefresh() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let (transport, courier, video) = try bench()
        await transport.answer(.unreachable)
        let clip = try #require(courier.send(text: "With a video", attachments: [video]))
        await courier.refresh()
        let before = await transport.sent.count
        await courier.refresh()
        #expect(await transport.sent.count == before + 1)
        await transport.answer(.accepted())
        await courier.refresh()
        #expect(courier.record.contains(clip, in: .sent))
    }
}
