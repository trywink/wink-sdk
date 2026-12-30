import Foundation
import Testing
import WinkProtocol

@testable import Wink

// What the person takes back, wherever it was.

@MainActor @Test func withdrawing() async throws {
    let transport = TestTransport()
    // Never handed to a transport: the row ends locally.
    let courier = makeCourier(nil)
    let kept = try #require(courier.send(text: "Never mind", attachments: []))
    courier.withdraw(kept)
    courier.transport = transport
    await courier.refresh()
    #expect(await transport.withdrawals.isEmpty)
    #expect(courier.record.instruction(kept) != nil && courier.record.contains(kept, in: .ended))
    // Handed over with no answer: the other side may have it, so it is taken back there, on the next round while it
    // cannot be reached.
    await transport.answer(.unreachable)
    let unanswered = try #require(courier.send(text: "Not that", attachments: []))
    await courier.refresh()
    courier.withdraw(unanswered)
    #expect(courier.record.instruction(unanswered) == nil)
    await courier.refresh()
    await transport.answer(.gone) // 404 after an unanswered POST.
    await courier.refresh()
    await courier.refresh()
    await transport.answer(.accepted())
    #expect(await transport.withdrawals == [unanswered, unanswered])
    #expect(courier.record.instruction(unanswered) != nil && courier.record.contains(unanswered, in: .ended))
    // Accepted, then taken back on the other side.
    let gone = try #require(courier.send(text: "Not this", attachments: []))
    await courier.refresh()
    courier.withdraw(gone)
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.withdrawals == [unanswered, unanswered, gone])
    let restored = Courier(folder: courier.record.root)
    for id in [kept, unanswered, gone] {
        #expect(restored.record.instruction(id) != nil)
        #expect(restored.record.contains(id, in: .ended))
    }
    // Taken meanwhile: a cancellation goes after it.
    let taken = try #require(courier.send(text: "Nor this", attachments: []))
    await courier.refresh()
    await transport.answer(.taken)
    courier.withdraw(taken)
    await courier.refresh()
    await transport.answer(.accepted())
    await courier.refresh()
    let cancellation = try #require(await transport.sent.last?.instruction)
    #expect(cancellation.effectiveKind == .cancellation && cancellation.refersTo == taken && cancellation.text.isEmpty)
    #expect(await transport.withdrawals == [unanswered, unanswered, gone, taken])
}

/// Discarded while its upload is under way, the upload reaches the
/// other side, so a withdrawal must follow it, and the files it reads stay until it is done.
@MainActor @Test func aTaskDiscardedWhileItGoesIsTakenBack() async throws {
    let transport = TestTransport()
    var upload = await transport.pauseNextSend()
    let courier = makeCourier(transport)
    let id = try #require(courier.send(text: "Discard me", attachments: [scratchFile("capture.png", "png bytes")]))
    let round = Task { await courier.refresh() }
    try await eventually { await !transport.started.isEmpty }
    courier.withdraw(id)
    // Out of the queue at once.
    #expect(outbox(courier).isEmpty)
    upload.finish()
    _ = await round.value
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.sent.map(\.instruction.id) == [id])
    #expect(await transport.sent.first?.files == ["capture.png": Data("png bytes".utf8)])
    #expect(await transport.withdrawals == [id], "the computer still has a task the person discarded")
    // Its files went once the round was done.
    #expect(
        !FileManager.default.fileExists(
            atPath: courier.record.file(id, in: .outbox).appendingPathComponent("capture.png").path
        )
    )
    #expect(courier.record.contains(id, in: .ended))
    // Discarded while it goes, and the send is answered `taken`: what follows is the withdrawal (whose own `taken`
    // sends the cancellation), never a correction or a failed row for the discarded task.
    await transport.answer(.taken)
    upload = await transport.pauseNextSend()
    let late = try #require(courier.send(text: "Discard me too", attachments: []))
    let second = Task { await courier.refresh() }
    try await eventually { await transport.started.contains(late) }
    courier.withdraw(late)
    upload.finish()
    _ = await second.value
    await courier.refresh()
    #expect(await transport.withdrawals == [id, late])
    #expect(await transport.sent.filter { $0.instruction.kind == .correction }.isEmpty)
    #expect(await transport.sent.filter { $0.instruction.kind == .cancellation }.map(\.instruction.refersTo) == [late])
    #expect(note(of: late, in: .failed, courier) == nil)
    // And answered with a refusal: no failed row for a task the person discarded.
    await transport.answer(.refused(Refusal(.notActive, code: "inactive")))
    upload = await transport.pauseNextSend()
    let refused = try #require(courier.send(text: "Discard me as well", attachments: []))
    let third = Task { await courier.refresh() }
    try await eventually { await transport.started.contains(refused) }
    courier.withdraw(refused)
    upload.finish()
    _ = await third.value
    await courier.refresh()
    #expect(await transport.withdrawals == [id, late, refused])
    #expect(note(of: refused, in: .failed, courier) == nil)
}

/// A withdrawal refused for good, because the device is paired again as a new sender, keeps the row.
///
/// What it handed before may wait there as another sender's, and a withdrawal of it is refused `notPaired`. The row stays, with
/// its files, and the withdrawal does not wait behind a hold-back the send had (as on the web).
@MainActor @Test func aWithdrawalRefusedForGoodKeepsTheRow() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try #require(courier.send(text: "Sent before the new pairing", attachments: [scratchFile("capture.png", "png bytes")]))
    await courier.refresh()
    await transport.answer(.refused(Refusal(.notPaired, code: "unknown")))
    courier.withdraw(id)
    #expect(outbox(courier).isEmpty)
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.withdrawals == [id])
    let back = try #require(courier.record.instruction(id))
    #expect(courier.record.files(of: back).map { try? Data(contentsOf: $0) } == [Data("png bytes".utf8)])
    #expect(await transport.sent.count == 1)
    #expect(await transport.edits.isEmpty)
    // A send held back an hour, then withdrawn: the withdrawal goes on the next round.
    await transport.answer(.refused(Refusal(.overCap, code: "over_cap", retryAt: Date().addingTimeInterval(3600))))
    let capped = try #require(courier.send(text: "Capped", attachments: []))
    await courier.refresh()
    await transport.answer(.accepted())
    courier.withdraw(capped)
    await courier.refresh()
    #expect(await transport.withdrawals == [id, capped])
}

@MainActor @Test func unansweredPostTakenDuringWithdrawalKeepsItsRowAcrossRestart() async throws {
    let t = TestTransport()
    let c = makeCourier(t)
    await t.answer(.unreachable)
    let task = try #require(c.send(text: "taken meanwhile", attachments: []))
    await c.refresh()
    let attempts = await t.sent.count
    #expect(attempts > 0)
    await t.answer(.taken)
    c.withdraw(task)
    await c.refresh()
    #expect(c.record.instruction(task)?.text == "taken meanwhile")
    await t.answer(.accepted())
    let restored = Courier(folder: c.record.root, transport: t)
    await restored.refresh()
    await restored.refresh()
    #expect(restored.record.instruction(task)?.text == "taken meanwhile")
    #expect(!restored.record.contains(task, in: .ended))
    #expect(await t.withdrawals == [task])
    let posts = await t.sent
    #expect(posts.filter { $0.instruction.id == task }.count == attempts)
    #expect(posts.filter { $0.instruction.refersTo == task && $0.instruction.effectiveKind == .cancellation }.count == 1)
}

@MainActor @Test func withdrawnTaskEndsChildrenAcrossRestarts() async throws {
    let t = TestTransport()
    let c = makeCourier(t)
    let task = try #require(c.send(text: "task", attachments: []))
    await c.refresh()
    let child = try #require(c.send(text: "message", attachments: [], thread: task))
    await c.refresh()
    c.withdraw(task)
    await c.refresh()
    let restored = Courier(folder: c.record.root, transport: t)
    #expect(restored.record.contains(task, in: .ended))
    #expect(restored.record.contains(child, in: .ended))
    #expect(restored.take(.receipts([Receipt(id: child, state: .received)])))
    #expect(!restored.record.wasReceived(child))
    #expect(restored.send(text: "more", attachments: [], thread: task) == nil)
    await restored.refresh()
    #expect(await t.sent.count == 2)
}

@MainActor @Test func offlineWithdrawalEndsUnsentMessages() async throws {
    let root = testFolder.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let c = Courier(folder: root)
    let id = try #require(c.send(text: "offline parent", attachments: []))
    let child = try #require(c.send(text: "private follow-up", attachments: [], thread: id))
    c.withdraw(id)
    let t = TestTransport()
    c.transport = t
    await c.refresh()
    await c.refresh()
    #expect(await t.sent.allSatisfy { $0.instruction.id != child })
}

/// The same for a task withdrawn before it ever went (offline).
@MainActor @Test func offlineWithdrawnTaskKeepsItsRow() async throws {
    let c = Courier(folder: scratchFolder())
    defer { try? FileManager.default.removeItem(at: c.record.root) }
    let task = try #require(c.send(text: "offline task", attachments: []))
    c.withdraw(task)
    #expect(c.record.contains(task, in: .ended))
    #expect(c.record.instruction(task) != nil, "the withdrawn task has no row left to show as withdrawn")
}
