import Foundation
import Testing
import WinkProtocol

@testable import Wink

// The id of an instruction, when the other side will not take it, or it is too old to go again.

/// The time an id says (`YYYYMMDDTHHMMSSZ-xxxx`).
private func time(of id: String) -> Date? {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(identifier: "UTC")
    format.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
    return format.date(from: String(id.prefix(16)))
}

/// A clock the other side says is off and an id another sender took are the two cases that need a new id.
///
/// `bad_time` comes with the other side's time. The overlay owns the ids: it gives the instruction a new one, on the corrected
/// clock, moves what it keeps of it, and the receipts for the new id reach that row.
@MainActor @Test func anIdTheOtherSideWillNotTakeIsReplaced() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.answerNext([.newID(clockOffset: 900)])
    let old = try #require(courier.send(text: "Fix the clock", attachments: [scratchFile("capture.png", "png bytes")]))
    #expect(courier.record.contains(old, in: .madeOffline))
    let before = Date().addingTimeInterval(900 - 5)
    await courier.refresh()
    #expect(courier.clockOffset == 900)
    let ids = outbox(courier).map(\.id)
    let new = try #require(ids.first)
    #expect(ids.count == 1 && new != old)
    let made = try #require(time(of: new))
    #expect(made > before && made < Date().addingTimeInterval(900 + 5))
    #expect(courier.record.instruction(new)?.text == "Fix the clock")
    #expect(courier.record.contains(new, in: .madeOffline) && !courier.record.contains(old, in: .madeOffline))
    #expect(courier.record.files(of: try #require(courier.record.instruction(new))).map(\.lastPathComponent) == ["capture.png"])
    await courier.refresh()
    let again = try #require(await transport.sent.last)
    #expect(again.instruction.id == new && again.files == ["capture.png": Data("png bytes".utf8)])
    // The receipts for the new id are that row's.
    #expect(await transport.push(.receipts([Receipt(id: new, state: .received)])))
    #expect(courier.record.wasReceived(new))
    // What is made from now on is on the corrected clock; an id another sender took changes no clock.
    await transport.answerNext([.newID(clockOffset: nil)])
    let next = try #require(courier.send(text: "Another", attachments: []))
    #expect(abs((time(of: next) ?? .distantPast).timeIntervalSince(Date().addingTimeInterval(900))) < 5)
    await courier.refresh()
    await courier.refresh()
    #expect(courier.clockOffset == 900)
    #expect(await transport.sent.filter { $0.instruction.text == "Another" }.map(\.instruction.id).count == 2)
    #expect(courier.record.instruction(next) == nil && outbox(courier).filter { $0.text == "Another" }.count == 1)
}

/// Puts an instruction in the outbox as the courier writes one, under an id of a given time (an app away for days).
@MainActor private func writeOld(_ courier: Courier, text: String, madeAt date: Date) throws -> String {
    let id = WinkProtocol.makeID(at: date)
    let box = courier.record.folder(of: .outbox).appendingPathComponent(id, isDirectory: true)
    try FileManager.default.createDirectory(at: box, withIntermediateDirectories: true)
    try WinkProtocol.encoder().encode(Instruction(id: id, text: text)).write(to: box.appendingPathComponent(Layout.manifest))
    return id
}

/// A new id must never make a second task.
///
/// An unanswered send whose id is older than the relay takes (7 days
/// and 10 minutes) fails before it goes, as expired; and a `bad_time` whose relay time agrees with this device's clock
/// says the id is too old, not the clock: the transport answers `gone` (the test transport
/// does the same), and the overlay fails it, as expired, with no new id. A clock really off still gets a new id.
@MainActor @Test func aNewIdNeverMakesASecondTask() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let stale = try writeOld(courier, text: "Away for eight days", madeAt: Date().addingTimeInterval(-Courier.maximumIDAge - 60))
    await courier.refresh()
    #expect(await transport.started.isEmpty)
    #expect(note(of: stale, in: .failed, courier) == "")
    // Not yet past it here, but past it for a relay a few minutes ahead: the relay says bad_time with a time that
    // agrees with this clock, so it is the id, and nothing gets a new id.
    await transport.judgesTime(relayAhead: 300)
    let edge = try writeOld(courier, text: "Just inside here", madeAt: Date().addingTimeInterval(-Courier.maximumIDAge + 120))
    await courier.refresh()
    #expect(await transport.sent.map(\.instruction.id) == [edge])
    #expect(note(of: edge, in: .failed, courier) == "")
    #expect(outbox(courier).filter { $0.text == "Just inside here" }.map(\.id) == [edge])
    #expect(courier.clockOffset == 0)
    // This device 20 minutes ahead of the relay: its ids are ahead of the relay's clock, and they do get a new one.
    await transport.judgesTime(relayAhead: -1200)
    let ahead = try #require(courier.send(text: "Clock ahead", attachments: []))
    await courier.refresh()
    await courier.refresh()
    #expect(courier.clockOffset == -1200)
    let sentAgain = await transport.sent.filter { $0.instruction.text == "Clock ahead" }.map(\.instruction.id)
    #expect(sentAgain.count == 2 && sentAgain.first == ahead && sentAgain.last != ahead)
    #expect(note(of: ahead, in: .failed, courier) == nil)
}

/// The state a move to a new id leaves when a kill cuts it off after (`whole`) or before the new folder's manifest is
/// written, after a send answered `newID` (which empties `.handed/<old>`), in the order `reidentify` writes: the files
/// linked, the offline note, the manifest.
@MainActor private func cutMove(_ courier: Courier, _ old: String, whole: Bool) throws -> String {
    let fm = FileManager.default
    let new = WinkProtocol.makeID(at: Date().addingTimeInterval(60))
    try Data().write(to: courier.record.file(old, in: .handed))
    try Data(new.utf8).write(to: courier.record.file(old, in: .renamed))
    let from = courier.record.file(old, in: .outbox)
    let to = courier.record.file(new, in: .outbox)
    try fm.createDirectory(at: to, withIntermediateDirectories: true)
    for name in try fm.contentsOfDirectory(atPath: from.path) where name != Layout.manifest {
        try fm.linkItem(at: from.appendingPathComponent(name), to: to.appendingPathComponent(name))
    }
    if courier.record.contains(old, in: .madeOffline) { courier.record.add(new, to: .madeOffline) }
    if whole {
        var instruction = try #require(courier.record.instruction(old))
        instruction.id = new
        try WinkProtocol.encoder().encode(instruction).write(to: to.appendingPathComponent(Layout.manifest))
    }
    return new
}

/// A move to a new id cut off by a kill is finished or undone when the courier starts, before the queue reads the
/// folder: one row, its files and its offline note, and the old id never goes again (it was kept nowhere).
@MainActor @Test func aMoveCutOffByAKillIsSettledWhenTheCourierStarts() async throws {
    let transport = TestTransport()
    let before = makeCourier(transport)
    await transport.answer(.unreachable)
    let old = try #require(before.send(text: "Moved", attachments: [scratchFile("capture.png", "png")]))
    await before.refresh()
    #expect(before.record.contains(old, in: .madeOffline))
    let new = try cutMove(before, old, whole: true)
    let after = Courier(folder: before.record.root, transport: transport)
    #expect(outbox(after).map(\.id) == [new])
    #expect(after.record.contains(new, in: .madeOffline) && !after.record.contains(old, in: .madeOffline))
    #expect(after.record.files(of: try #require(after.record.instruction(new))).count == 1)
    #expect(names(in: after.record.folder(of: .renamed)).isEmpty)
    let sentBefore = await transport.sent.count
    await transport.answer(.accepted())
    await after.refresh()
    #expect(await transport.sent.dropFirst(sentBefore).map(\.instruction.id) == [new])
    // Cut before the new manifest: undone, and the old one goes again (to be answered newID again).
    await transport.answer(.unreachable)
    let other = try #require(after.send(text: "Moved back", attachments: [scratchFile("capture.png", "png")]))
    await after.refresh()
    let half = try cutMove(after, other, whole: false)
    let again = Courier(folder: after.record.root, transport: transport)
    #expect(outbox(again).filter { $0.text == "Moved back" }.map(\.id) == [other])
    #expect(!FileManager.default.fileExists(atPath: again.record.file(half, in: .outbox).path))
    #expect(!again.record.contains(half, in: .madeOffline) && again.record.contains(other, in: .madeOffline))
    await transport.answer(.accepted())
    await again.refresh()
    #expect(await transport.sent.last?.instruction.id == other)
    #expect(again.record.files(of: try #require(again.record.instruction(other))).count == 1)
}

/// Cut off after the new manifest, and the person withdraws the old row before anything settled it: the move is
/// finished first and the withdrawal follows the new id, which never goes.
@MainActor @Test func withdrawingTheOldRowOfACutMove() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.answer(.unreachable)
    let old = try #require(courier.send(text: "Moved", attachments: []))
    await courier.refresh()
    let new = try cutMove(courier, old, whole: true)
    courier.withdraw(old)
    await transport.answer(.accepted())
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.sent.map(\.instruction.id).filter { $0 == new }.isEmpty)
    #expect(courier.record.instruction(new) != nil && courier.record.contains(new, in: .ended))
}

/// Bytes already sent once with no answer never get a new id, whatever the clocks say, so the computer never gets them twice.
///
/// A phone a day slow sends, the answer is lost, the app is away for days and loses its offset with the restart; the relay
/// then sees the id past its window and its `now` a day off. Its `bad_time` is `gone`.
@MainActor @Test func anOldRetryIsNeverGivenANewId() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try writeOld(courier, text: "Sent from a slow clock", madeAt: Date().addingTimeInterval(-Courier.maximumIDAge + 3600))
    await transport.answer(.unreachable)
    await courier.refresh()
    #expect(await transport.started == [id])
    await transport.answer(.accepted())
    await transport.judgesTime(relayAhead: 86_400)
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.started == [id, id])
    #expect(note(of: id, in: .failed, courier) == "")
    #expect(courier.clockOffset == 0 && outbox(courier).map(\.id) == [id])
}

/// The age check takes only a send not answered yet: one the other side accepted and still holds, with no `expires`
/// (a transport may leave it out), waits for its receipt however old its id, as on the web.
@MainActor @Test func theAgeCheckLeavesAnAcceptedInstruction() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try writeOld(
        courier,
        text: "Accepted eight days ago, waiting for the computer",
        madeAt: Date().addingTimeInterval(-Courier.maximumIDAge - 60)
    )
    try Data(contentsOf: courier.record.file(id, in: .outbox).appendingPathComponent(Layout.manifest))
        .write(to: courier.record.file(id, in: .sent))
    await courier.refresh()
    #expect(await transport.started.isEmpty)
    #expect(note(of: id, in: .failed, courier) == nil)
    #expect(await transport.push(.receipts([Receipt(id: id, state: .working)])))
    #expect(courier.record.wasReceived(id))
}

@MainActor @Test func reidentificationMovesDependentMessages() async throws {
    let root = testFolder.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let c = Courier(folder: root)
    let id = try #require(c.send(text: "first", attachments: []))
    let child = try #require(c.send(text: "question", attachments: [], thread: id))
    let t = TestTransport()
    await c.refresh()
    await t.answerNext([.newID(clockOffset: nil)])
    c.transport = t
    for _ in 0..<4 { await c.refresh() }
    let posts = await t.sent
    let parent = try #require(posts.first { $0.instruction.id != id && $0.instruction.text == "first" })
    let message = try #require(posts.first { $0.instruction.id == child })
    #expect(message.instruction.thread == parent.instruction.id)
}

@MainActor @Test func oldIDNeedsExplicitResend() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.answerNext([.refused(.init(.idTooOld, code: "id_too_old"))])
    let old = try #require(courier.send(text: "Keep me", attachments: [scratchFile("capture.png", "sample")]))
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.sent.count == 1)
    courier.resend(old)
    courier.resend(old)
    await courier.refresh()
    let attempts = await transport.sent
    try #require(attempts.count == 2)
    var expected = attempts[0].instruction
    #expect(attempts[1].instruction.id != old)
    expected.id = attempts[1].instruction.id
    #expect(attempts[1].instruction == expected)
    #expect(attempts[1].files["capture.png"] == Data("sample".utf8))
}

@MainActor @Test func oldIDAfterLostResponse() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.answerNext([.unreachable, .gone])
    let old = try #require(courier.send(text: "Possibly admitted", attachments: []))
    await courier.refresh()
    await courier.refresh()
    courier.resend(old)
    await courier.refresh()
    let ids = await transport.sent.map { $0.instruction.id }
    #expect(ids == [old, old])
    #expect(courier.record.contains(old, in: .expired))
}

@MainActor @Test func oldIDHeldWithReply() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.answerNext([.refused(.init(.idTooOld, code: "id_too_old"))])
    let past = Date().addingTimeInterval(-6.5 * 86400)
    let id = try writeOld(courier, text: "Held", madeAt: past)
    let reply = try #require(courier.send(text: "More", attachments: [], thread: id))
    await courier.refresh()
    try FileManager.default.setAttributes(
        [.modificationDate: past],
        ofItemAtPath: courier.record.file(id, in: .failed).path
    )
    await courier.refresh()
    #expect(courier.awaitsResend(id))
    #expect(await transport.sent.count == 1)
    courier.resend(id)
    let parent = try #require(courier.record.instruction(reply)?.thread)
    #expect(parent != id)
    #expect(courier.record.instruction(parent)?.text == "Held")
}

@MainActor @Test func oldIDRejectsRepliesToReplacedParentAfterRestart() async throws {
    let transport = TestTransport()
    let sender = makeCourier(transport)
    await transport.answerNext([.refused(.init(.idTooOld, code: "id_too_old"))])
    let old = try #require(sender.send(text: "Task", attachments: []))
    await sender.refresh()
    sender.resend(old)
    await sender.refresh()
    let current = try #require(await transport.sent.last?.instruction.id)
    try #require(current != old)
    let restored = Courier(folder: sender.record.root, transport: transport)
    #expect(restored.send(text: "Late reply", attachments: [], thread: old) == nil)
    #expect(restored.send(text: "Late correction", attachments: [], kind: .correction, refersTo: old) == nil)
    let reply = try #require(restored.send(text: "Current reply", attachments: [], thread: current))
    await restored.refresh()
    let posts = await transport.sent.map(\.instruction)
    #expect(posts.map(\.id) == [old, current, reply])
    #expect(posts.last?.thread == current)
}

@MainActor @Test func oldIDLateWorkingOverridesLocalExpiryOnly() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.answer(.gone)
    let id = try #require(courier.send(text: "Late", attachments: []))
    await courier.refresh()
    #expect(courier.record.contains(id, in: .expired))
    let working = Receipt(id: id, state: .working, note: "Started")
    #expect(courier.take(.receipts([working])))
    #expect(!courier.record.contains(id, in: .expired))
    #expect(!courier.record.contains(id, in: .failed))
    #expect(note(of: id, in: .working, courier) == "Started")
    #expect(courier.take(.receipts([Receipt(id: id, state: .failed, note: "Host failed"), working])))
    #expect(note(of: id, in: .failed, courier) == "Host failed")
    #expect(!courier.record.contains(id, in: .working))
    await courier.refresh()
    #expect(await transport.sent.count == 1)
}

@MainActor @Test func oldIDClockCorrectionRequiresConsentAfterRestart() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let now = Date().addingTimeInterval(660)
    let response = try #require(
        HTTPURLResponse(
            url: URL(string: "https://relay.example")!,
            statusCode: 422,
            httpVersion: nil,
            headerFields: nil
        )
    )
    let body = try JSONSerialization.data(withJSONObject: ["error": "id_too_old", "now": now.timeIntervalSince1970 * 1000])
    do {
        try RelayFailure.check(response, body)
        Issue.record("Expected rejection")
    } catch let error as RelayFailure {
        await transport.answerNext([try #require(error.finalOutcome(isFirstPost: true))])
    }
    let old = try #require(courier.send(text: "Slow clock", attachments: []))
    await courier.refresh()
    #expect(courier.clockOffset == 0)
    let restored = Courier(folder: courier.record.root, transport: transport)
    await restored.refresh()
    #expect(restored.clockOffset == 0)
    #expect(await transport.sent.count == 1)
    let before = Date().addingTimeInterval(660 - 5)
    restored.resend(old)
    await restored.refresh()
    let new = try #require(await transport.sent.last?.instruction.id)
    #expect(new != old)
    let made = try #require(time(of: new))
    #expect(made > before && made < Date().addingTimeInterval(660 + 5))
}
