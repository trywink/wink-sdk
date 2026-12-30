import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor struct CancelDeliveryTests {
    private let folder = testFolder.appendingPathComponent(UUID().uuidString)
    private let transport = TestTransport()

    @Test func queuedVideoAndActiveUploadUseDifferentWithdrawals() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let courier = Courier(folder: folder, transport: transport)
        let clip = folder.appendingPathComponent("clip.mp4")
        let bytes = Data([1, 2, 3, 4])
        try bytes.write(to: clip)
        let upload = await transport.pauseNextSend()
        defer { upload.finish() }
        let first = try #require(courier.send(text: "first", attachments: [clip]))
        try await eventually { await !transport.started.isEmpty }
        try #require(await transport.started == [first])
        let second = try #require(courier.send(text: "second", attachments: [clip]))
        #expect(courier.activity(first) == .sending)
        #expect(courier.activity(second) == .sending)
        #expect(!courier.record.contains(second, in: .handed))

        courier.cancel(try #require(courier.record.instruction(second)))
        #expect(courier.record.contains(second, in: .ended))
        #expect(courier.activity(second) == nil)
        #expect(courier.activity(first) == .sending)
        courier.cancel(try #require(courier.record.instruction(first)))
        #expect(courier.record.contains(first, in: .withdrawn))
        upload.finish()
        await courier.refresh()
        await Courier(folder: folder, transport: transport).refresh()

        #expect(await transport.started == [first])
        #expect(await transport.sent.first?.files == ["clip.mp4": bytes])
        #expect(await transport.withdrawals == [first])
        #expect(courier.record.contains(first, in: .ended))
        #expect(courier.record.contains(second, in: .ended))
    }

    @Test func acceptedVideoStillNeedsWithdrawalBeforeReceipt() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let courier = Courier(folder: folder, transport: transport)
        let id = try #require(courier.send(text: "accepted", attachments: []))
        await courier.refresh()
        #expect(courier.activity(id) == .awaitingHost)
        courier.cancel(try #require(courier.record.instruction(id)))
        await courier.refresh()
        #expect(await transport.withdrawals == [id])
        #expect(await transport.started == [id])
        #expect(courier.record.contains(id, in: .ended))
    }

    @Test func takenDuringWithdrawalAfterRestartSendsOneCancellation() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let courier = Courier(folder: folder, transport: transport)
        await transport.answer(.unreachable)
        let id = try #require(courier.send(text: "lost reply", attachments: []))
        await courier.refresh()
        #expect(courier.activity(id) == nil)
        courier.transport = nil
        courier.cancel(try #require(courier.record.instruction(id)))
        await courier.refresh()
        #expect(courier.record.contains(id, in: .withdrawn))
        #expect(await transport.started == [id])

        await transport.answer(.accepted())
        await transport.answerNext([.taken])
        let restored = Courier(folder: folder, transport: transport)
        await restored.refresh()
        await restored.refresh()
        #expect(await transport.withdrawals == [id])
        let posts = await transport.sent.map(\.instruction)
        #expect(posts.map(\.effectiveKind) == [.instruction, .cancellation])
        #expect(posts.last?.refersTo == id)
        #expect(!restored.record.contains(id, in: .ended))
    }

    @Test(arguments: ["received", "a" + String(repeating: "\u{301}", count: 2459) + String(repeating: "x", count: 81)])
    func receiptAfterRowWasDrawnUsesCancellationDirectly(text: String) async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let courier = Courier(folder: folder, transport: transport)
        let id = try #require(courier.send(text: text, attachments: []))
        await courier.refresh()
        let row = try #require(courier.record.instruction(id))
        courier.take(.receipts([Receipt(id: id, state: .received)]))
        courier.cancel(row)
        await courier.refresh()
        #expect(await transport.withdrawals.isEmpty)
        let posts = await transport.sent.map(\.instruction)
        #expect(posts.map(\.effectiveKind) == [.instruction, .cancellation])
        #expect(posts.last?.refersTo == id)
        #expect(posts.last?.text == (text.utf8.count == 5_000 ? "" : row.text))
    }
}
