import Foundation
import Testing
import WinkProtocol

@testable import Wink

// The overlay talks to the outside through one transport (`WinkTransport`): its side, the courier, against a transport
// that lives in these tests only. What the courier writes is what the queue and the conversations are drawn from.

@MainActor @Test func aTaskGoesWithItsFilesOnce() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try #require(
        courier.send(
            text: "Give the badge more room",
            attachments: [scratchFile("capture.png", "png bytes"), scratchFile("voice.m4a", "m4a bytes")]
        )
    )
    #expect(await courier.refresh())
    let sent = await transport.sent
    #expect(sent.count == 1)
    let first = try #require(sent.first)
    #expect(first.instruction.id == id && first.instruction.text == "Give the badge more room")
    #expect(first.instruction.metadata == ["screen": "Settings"])
    #expect(first.instruction.attachments?.map(\.name) == ["capture.png", "voice.m4a"])
    #expect(first.files == ["capture.png": Data("png bytes".utf8), "voice.m4a": Data("m4a bytes".utf8)])
    #expect(await transport.connections == 1)
    // Nothing changed: it does not go again.
    await courier.refresh()
    #expect(await transport.sent.count == 1)
    #expect(await transport.connections == 1)
}

@MainActor @Test func aMessageNamesItsTaskAndTheQuestionItAnswers() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try #require(
        courier.send(text: "Always", attachments: [], thread: "20261206T193320Z-9443", answers: "20261206T193512Z-a1b2", option: 1)
    )
    await courier.refresh()
    let message = try #require(await transport.sent.first?.instruction)
    #expect(message.id == id && message.effectiveKind == .message && message.thread == "20261206T193320Z-9443")
    #expect(message.answers == "20261206T193512Z-a1b2" && message.option == 1)
}

@MainActor @Test func whatDoesNotGoWaitsForTheNextRound() async throws {
    let transport = TestTransport()
    await transport.answer(.unreachable)
    await transport.reachable(false)
    let courier = makeCourier(transport)
    let id = try #require(courier.send(text: "Later", attachments: []))
    // Made while the computer was not listening: the queue says so.
    #expect(courier.record.contains(id, in: .madeOffline))
    #expect(await courier.refresh() == false)
    #expect(await transport.sent.count == 1)
    await courier.refresh()
    #expect(await transport.sent.count == 2)
    await transport.answer(.accepted())
    await transport.reachable(true)
    #expect(await courier.refresh())
    #expect(await transport.sent.count == 3)
    await courier.refresh()
    #expect(await transport.sent.count == 3)
    #expect(outbox(courier).map(\.id) == [id])
}

@MainActor @Test func aChangeGoesAsAReplacementWithOnlyTheNewFiles() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try #require(
        courier.send(text: "Bigger", attachments: [scratchFile("capture.png", "first"), scratchFile("voice.m4a", "said")])
    )
    await courier.refresh()
    #expect(courier.rewrite(id, text: "Much bigger", replacing: nil))
    await courier.refresh()
    // The whole instruction as it now stands, and no file: the other side has them.
    let text = try #require(await transport.edits.first)
    #expect(text.instruction == courier.record.instruction(id) && text.instruction.text == "Much bigger" && text.files.isEmpty)
    #expect(await transport.sent.count == 1)
    // A new capture takes the place of the one it had; the voice note stays, and only the new file goes.
    #expect(courier.rewrite(id, text: "Much bigger", replacing: .init(file: scratchFile("capture 2.png", "second"))))
    await courier.refresh()
    let again = try #require(await transport.edits.last)
    #expect(await transport.edits.count == 2)
    #expect(await transport.sent.count == 1)
    #expect(again.instruction.id == id && again.instruction.attachments?.map(\.name) == ["capture 2.png", "voice.m4a"])
    #expect(again.files == ["capture 2.png": Data("second".utf8)])
    // Nothing changed since: nothing goes.
    await courier.refresh()
    #expect(await transport.edits.count == 2)
}

/// The next edit is built on the instruction as it travelled, as the transport gave it back: what it added to the files
/// the other side has stays, so the transport keeps no record of its own.
@MainActor @Test func anEditIsBuiltOnWhatWent() async throws {
    let transport = TestTransport()
    await transport.addsToWhatGoes()
    let courier = makeCourier(transport)
    let id = try #require(
        courier.send(text: "Bigger", attachments: [scratchFile("capture.png", "first"), scratchFile("voice.m4a", "said")])
    )
    await courier.refresh()
    #expect(courier.rewrite(id, text: "Much bigger", replacing: .init(file: scratchFile("capture 2.png", "second"))))
    await courier.refresh()
    let edit = try #require(await transport.edits.first)
    #expect(edit.instruction.text == "Much bigger")
    // The voice note the other side has goes as it went, with its file; the new capture has none yet.
    #expect(edit.instruction.attachments?.map(\.file?.id) == [nil, String(format: "%032x", 2)])
    #expect(edit.files.keys.sorted() == ["capture 2.png"])
    #expect(courier.rewrite(id, text: "Bigger still", replacing: nil))
    await courier.refresh()
    let next = try #require(await transport.edits.last)
    #expect(
        next.instruction.attachments?.map(\.file?.id) == [String(format: "%032x", 3), String(format: "%032x", 2)] && next.files.isEmpty
    )
}

@MainActor @Test func aChangeTheComputerHadTakenGoesAsACorrection() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try #require(courier.send(text: "Blue", attachments: []))
    await courier.refresh()
    #expect(courier.rewrite(id, text: "Green", replacing: nil))
    await transport.answer(.taken)
    await courier.refresh()
    await transport.answer(.accepted())
    await courier.refresh()
    let correction = try #require(await transport.sent.last?.instruction)
    #expect(correction.effectiveKind == .correction && correction.refersTo == id && correction.text == "Green")
    #expect(correction.metadata == ["screen": "Settings"])
    // Once the computer said it has it, it cannot be changed here.
    await transport.push(.receipts([Receipt(id: id, state: .received)]))
    #expect(!courier.rewrite(id, text: "Red", replacing: nil))
}

/// A `send` for an id is always the same instruction (an id is sealed once, and a retry sends the same bytes):
/// changed after a send that got no answer, the first one goes again, with its files, and the change follows as an edit.
@MainActor @Test func aChangeAfterAnUnansweredSendGoesAsAnEdit() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.answer(.unreachable)
    let id = try #require(courier.send(text: "First words", attachments: [scratchFile("capture.png", "first")]))
    await courier.refresh()
    #expect(courier.rewrite(id, text: "Second words", replacing: .init(file: scratchFile("capture 2.png", "second"))))
    await courier.refresh()
    await transport.answer(.accepted())
    await courier.refresh()
    await courier.refresh()
    let sends = await transport.sent.filter { $0.instruction.id == id }
    #expect(sends.count >= 2 && sends.allSatisfy { $0.instruction.text == "First words" })
    #expect(sends.allSatisfy { $0.files == ["capture.png": Data("first".utf8)] })
    let edits = await transport.edits
    #expect(edits.map(\.instruction.text) == ["Second words"])
    #expect(edits.first?.files == ["capture 2.png": Data("second".utf8)])
    // Once the edit went, the capture it replaced goes from the folder.
    #expect(
        !FileManager.default.fileExists(
            atPath: courier.record.file(id, in: .outbox).appendingPathComponent("capture.png").path
        )
    )
}

/// An edit or a withdrawal of one the other side holds no longer (it expired there): the edit ends it, failed;
/// the withdrawal has nothing to take back.
@MainActor @Test func whatTheOtherSideHoldsNoLonger() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let edited = try #require(courier.send(text: "Blue", attachments: []))
    let withdrawn = try #require(courier.send(text: "Red", attachments: []))
    await courier.refresh()
    #expect(courier.rewrite(edited, text: "Green", replacing: nil))
    await transport.answer(.gone)
    courier.withdraw(withdrawn)
    await courier.refresh()
    await courier.refresh()
    #expect(note(of: edited, in: .failed, courier) == "")
    #expect(await transport.edits.count == 1)
    #expect(await transport.withdrawals == [withdrawn])
}

@MainActor @Test func withoutATransportNothingLeavesAndNothingComes() async throws {
    let courier = makeCourier(nil)
    let id = try #require(courier.send(text: "Waits", attachments: [scratchFile("capture.png", "bytes")]))
    #expect(await courier.refresh() == false)
    #expect(outbox(courier).map(\.id) == [id])
    #expect(courier.record.files(of: outbox(courier)[0]).map(\.lastPathComponent) == ["capture.png"])
}

@Test func aReplacementKeepsWhatTheOtherSideHas() {
    let file = Instruction.Attachment.File(
        id: String(repeating: "0", count: 32),
        key: String(repeating: "ab", count: 32),
        sha256: String(repeating: "cd", count: 32),
        size: 20
    )
    let before = Instruction(
        id: "20261204T115839Z-3f2a",
        text: "Blue",
        attachments: [
            .init(name: "capture.png", contentType: "image/png", size: 5, file: file),
            .init(name: "voice.m4a", contentType: "audio/mp4", size: 4, file: file),
        ]
    )
    let now = Instruction(
        id: before.id,
        text: "Green",
        attachments: [
            .init(name: "capture.png", contentType: "image/png", size: 6),
            .init(name: "voice.m4a", contentType: "audio/mp4", size: 4),
        ]
    )
    let (next, new) = Courier.edit(turning: before, into: now)
    #expect(next.text == "Green")
    // Another size is another file.
    #expect(next.attachments?.map(\.file) == [nil, file] && new == ["capture.png"])
}

@MainActor @Test func aRefusalEndsItUnlessItSaysWhenToTryAgain() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    // Refused for good: failed, with the queue's own text, and not tried again.
    await transport.answer(.refused(Refusal(.tooLarge, code: "file_too_large")))
    let large = try #require(courier.send(text: "A long video", attachments: [scratchFile("recording.mp4", "bytes")]))
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.sent.count == 1)
    #expect(note(of: large, in: .failed, courier) == "The file is too large. Try a smaller attachment.")
    // Even repeated rounds must wait until the exact retry deadline.
    let deadline = Date(timeIntervalSince1970: ceil(Date().timeIntervalSince1970) + 1200)
    courier.retryNow = { deadline.addingTimeInterval(-1) }
    await transport.answer(.refused(Refusal(.overCap, code: "over_cap", retryAt: deadline)))
    let capped = try #require(courier.send(text: "One more", attachments: []))
    await courier.refresh()
    await transport.answer(.accepted())
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.sent.filter { $0.instruction.id == capped }.count == 1)
    courier.retryNow = { deadline }
    await courier.refresh()
    #expect(await transport.sent.filter { $0.instruction.id == capped }.count == 2)
    #expect(note(of: capped, in: .failed, courier) == nil)
    // A refused edit ends the edit, not the instruction: the record goes back to it as it last went, with the capture
    // that went, and the row stays as it was.
    let shot = try #require(courier.send(text: "With a capture", attachments: [scratchFile("capture.png", "first")]))
    await courier.refresh()
    #expect(courier.rewrite(capped, text: "One more, changed", replacing: nil))
    #expect(courier.rewrite(shot, text: "With another capture", replacing: .init(file: scratchFile("capture 2.png", "second"))))
    await transport.answer(.refused(Refusal(.notActive, code: "inactive")))
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.edits.count == 2)
    #expect(note(of: capped, in: .failed, courier) == nil && note(of: shot, in: .failed, courier) == nil)
    #expect(courier.record.instruction(capped)?.text == "One more")
    let restored = try #require(courier.record.instruction(shot))
    #expect(restored.text == "With a capture" && courier.record.files(of: restored).map(\.lastPathComponent) == ["capture.png"])
    #expect(try Data(contentsOf: try #require(courier.record.files(of: restored).first)) == Data("first".utf8))
    #expect(
        !FileManager.default.fileExists(
            atPath: courier.record.file(shot, in: .outbox).appendingPathComponent("capture 2.png").path
        )
    )
    // A withdrawal told when is tried again then, not before; refused for good, it ends the withdrawal, not the
    // instruction: the row is back in the queue as it stood, and nothing goes again.
    await transport.answer(.accepted())
    let gone = try #require(courier.send(text: "Take it back", attachments: []))
    await courier.refresh()
    let withdrawalDeadline = deadline.addingTimeInterval(1)
    await transport.answer(.refused(Refusal(.other, code: "rate_limited", retryAt: withdrawalDeadline)))
    courier.withdraw(gone)
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.withdrawals == [gone])
    courier.retryNow = { withdrawalDeadline }
    await transport.answer(.refused(Refusal(.notPaired, code: "revoked")))
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.withdrawals == [gone, gone])
    #expect(courier.record.instruction(gone)?.text == "Take it back" && outbox(courier).contains { $0.id == gone })
    #expect(await transport.sent.filter { $0.instruction.id == gone }.count == 1)
    #expect(note(of: gone, in: .failed, courier) == nil)
}

/// Once no edit can follow (the computer has it, or it ended), how it travelled and what was handed go: on a sealed
/// channel `.went` holds each file's key.
@MainActor @Test func whatNoEditCanFollowKeepsNoKeys() async throws {
    let transport = TestTransport()
    await transport.addsToWhatGoes()
    await transport.expiresAfter(3600)
    let courier = makeCourier(transport)
    let taken = try #require(courier.send(text: "Taken", attachments: [scratchFile("capture.png", "png bytes")]))
    await courier.refresh()
    let marks: [CourierRecord.Section] = [.travelled, .handed, .expiry]
    #expect(marks.allSatisfy { courier.record.contains(taken, in: $0) })
    #expect(await transport.push(.receipts([Receipt(id: taken, state: .received)])))
    #expect(!marks.contains { courier.record.contains(taken, in: $0) })
    // Ended here: the same.
    let ended = try #require(courier.send(text: "Ended", attachments: []))
    await courier.refresh()
    #expect(courier.rewrite(ended, text: "Ended, changed", replacing: nil))
    await transport.answer(.gone)
    await courier.refresh()
    #expect(note(of: ended, in: .failed, courier) == "")
    #expect(!marks.contains { courier.record.contains(ended, in: $0) })
}

/// An unreachable edit is the edit again on the next round, never a correction (the same in the web SDK).
@MainActor @Test func anUnansweredEditGoesAgain() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try #require(courier.send(text: "Blue", attachments: []))
    await courier.refresh()
    #expect(courier.rewrite(id, text: "Green", replacing: nil))
    await transport.answer(.unreachable)
    await courier.refresh()
    await transport.answer(.accepted())
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.edits.map(\.instruction.text) == ["Green", "Green"])
    #expect(await transport.sent.count == 1)
}

@MainActor @Test func whatExpiredWithNoReceiptFails() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await transport.expiresAfter(3600)
    let lost = try #require(courier.send(text: "Never collected", attachments: []))
    let had = try #require(courier.send(text: "Collected", attachments: []))
    await courier.refresh()
    #expect(await transport.push(.receipts([Receipt(id: had, state: .received)])))
    // An edit keeps the time its instruction had.
    #expect(courier.rewrite(lost, text: "Changed once", replacing: nil))
    await courier.refresh()
    #expect(await transport.edits.count == 1)
    #expect(note(of: lost, in: .failed, courier) == nil)
    courier.retryNow = { Date().addingTimeInterval(3601) }
    await courier.refresh()
    #expect(note(of: lost, in: .failed, courier) == "")
    #expect(note(of: had, in: .failed, courier) == nil)
    // Ended: it does not go again.
    #expect(courier.rewrite(lost, text: "Changed", replacing: nil) == true)
    await courier.refresh()
    #expect(await transport.edits.count == 1)
}

@MainActor @Test func nothingGoesWhileTheDeviceIsNotPaired() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await courier.refresh()
    #expect(await transport.push(.pairing(.unpaired)))
    let id = try #require(courier.send(text: "Waits for the pairing", attachments: []))
    await courier.refresh()
    #expect(await transport.sent.isEmpty)
    await transport.push(.pairing(.revoked))
    await courier.refresh()
    #expect(await transport.sent.isEmpty)
    await transport.push(.pairing(.paired))
    await courier.refresh()
    #expect(await transport.sent.map(\.instruction.id) == [id])
}

@MainActor @Test func twentyFirstWaitsForFinalAndResumes() async throws {
    let t = TestTransport()
    let c = makeCourier(t)
    for i in 0...20 { _ = try #require(c.send(text: String(i), attachments: [])) }
    await c.refresh()
    #expect(await t.sent.count == 20)
    let id = try #require(await t.sent.first?.instruction.id)
    #expect(c.take(.receipts([Receipt(id: id, state: .received)])))
    await c.refresh()
    #expect(await t.sent.count == 20)
    #expect(c.take(.receipts([Receipt(id: id, state: .done)])))
    await c.refresh()
    #expect(await t.sent.count == 21)
}

@MainActor @Test func pairingAgainKeepsLocalDraftsWithoutReplayingDeliveredItems() async throws {
    let old = TestTransport()
    let replacement = TestTransport()
    let courier = makeCourier(old)
    let accepted = try #require(courier.send(text: "Already sent", attachments: []))
    await courier.refresh()
    #expect(await old.sent.map(\.instruction.id) == [accepted])
    #expect(await old.push(.pairing(.revoked)))
    let held = try #require(courier.send(text: "Local only", attachments: []))
    await courier.refresh()
    #expect(await old.sent.map(\.instruction.id) == [accepted])
    courier.transport = replacement
    await courier.refresh()
    await old.push(.pairing(.revoked))
    await replacement.push(.pairing(.paired))
    await courier.refresh()
    await courier.refresh()
    #expect(await replacement.sent.map(\.instruction.id) == [held])
    #expect(await replacement.edits.isEmpty)
    #expect(await replacement.withdrawals.isEmpty)
}
