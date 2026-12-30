import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

@Suite struct RelayTests {
    @Test func previousEnrollmentOnlyRestoresLocalTools() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let folder = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let phone = try Identity()
        let host = try Identity()
        var state = RelayState(
            origin: "https://relay.example",
            channel: Data(count: 16),
            kid: phone.keys.kid.relayHex,
            signing: host.keys.signing,
            receiving: host.keys.receiving,
            pairedAt: .now
        )
        #expect(!state.canRestoreTools)
        let device = try RelayDevice(folder: folder, state: state, identity: phone)
        await device.confirmEnrolment()
        let saved = try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: folder.appendingPathComponent("device.json")))
        let restored = try RelayDevice(folder: folder, state: saved, identity: phone)
        #expect(restored.restoredTools)
        #expect(await restored.isEnrolled == false)
        #expect(await restored.canSend == false)
        state.presence = .now
        #expect(state.canRestoreTools)
        state.presence = nil
        state.after = 1
        #expect(state.canRestoreTools)
        state.enrolment = Data([1])
        #expect(!state.canRestoreTools)
        state.enrolment = nil
        state.revoked = true
        #expect(!state.canRestoreTools)
    }

    @Test(arguments: [0, 1, 1_048_576, 1_048_577])
    func streamedFile(size: Int) throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let source = testFolder.appendingPathComponent(UUID().uuidString)
        let scratch = source.appendingPathExtension("sealed")
        defer {
            try? FileManager.default.removeItem(at: source)
            try? FileManager.default.removeItem(at: scratch)
        }
        let plain = Data(repeating: 42, count: size)
        try plain.write(to: source)
        let result = try SealedFile.seal(source: source, size: size, scratch: scratch)
        let wire = try Data(contentsOf: scratch)
        #expect(wire.count == SealedFile.sealedByteCount(ofPlain: size))
        #expect(try SealedFile.open(wire, key: result.key, sha256: result.sha256) == plain)
        #expect(throws: CocoaError.self) { try SealedFile.seal(source: source, size: size + 1, scratch: scratch) }
    }

    @Test func mixedBundle() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let entry = ThreadEntry(id: WinkProtocol.makeID(), thread: WinkProtocol.makeID(), kind: .note, text: "ok")
        let data = try WinkProtocol.encoder().encode(entry)
        let json = String(decoding: data, as: UTF8.self)
        let bytes = Data(#"{"entries":[{"kind":"future"},\#(json),null]}"#.utf8)
        let bundle = try WinkProtocol.decoder().decode(RelayDevice.Bundle.self, from: bytes)
        #expect(bundle.entries.map { $0.id } == [entry.id])
    }

    @Test func replaceKeys() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let root = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let host = try Identity()
        let phone = try Identity()
        let old = root.appendingPathComponent("old")
        try Data([1]).write(to: old)
        let keys = RelayKeys(
            save: { try $1.write(to: root.appendingPathComponent($0), options: .withoutOverwriting) },
            read: { try Data(contentsOf: root.appendingPathComponent($0)) },
            remove: { name in
                let removal: Void? = try? FileManager.default.removeItem(at: root.appendingPathComponent(name))
                return removal != nil
            }
        )
        let state = RelayState(
            origin: "https://relay.example",
            channel: Data(count: 16),
            kid: phone.keys.kid.relayHex,
            signing: host.keys.signing,
            receiving: host.keys.receiving,
            retired: ["old"]
        )
        let device = try RelayDevice(folder: root, state: state, identity: phone)
        let path = root.appendingPathComponent("device.json")
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: false)
        do {
            try await device.install(keys)
            Issue.record("unexpected save")
        } catch {}
        #expect(try keys.read("old") == Data([1]))
        #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent(state.kid).path))
        try FileManager.default.removeItem(at: path)
        try await device.install(keys)
        #expect(!FileManager.default.fileExists(atPath: old.path))
        let locked = RelayKeys(save: keys.save, read: { _ in throw SealError.badKey })
        #expect(throws: SealError.self) { try RelayDevice.restore(root, keys: locked) }
        _ = try RelayDevice.restore(root, keys: keys)
    }

    @Test func neverConnectedHost() throws {
        let page = Data(#"{"host":{"connected":false,"since":null},"envelopes":[]}"#.utf8)
        let answer = try RelayAnswer.decode(RelayAnswer.Page.self, from: page)
        #expect(answer.host?.connected == false)
        #expect(answer.host?.since == nil)
    }

    @Test func sizes() {
        guard #available(macOS 26, iOS 26, *) else { return }
        #expect(SealedFile.sealedByteCount(ofPlain: 0) == 16)
        #expect(SealedFile.sealedByteCount(ofPlain: 5_242_800) == 5_242_880)
        #expect(SealedFile.sealedByteCount(ofPlain: 5_242_801) == 5_242_881)
        #expect(SealedFile.sealedByteCount(ofPlain: 24_999_616) == 25_000_000)
    }

    @Test func everythingWaitsWhileNothingIsReached() {
        var backoff = SendBackoff()
        let failed = Date()
        backoff.note(.unreachable, of: "a")
        #expect(backoff.nextSend > failed && !backoff.isOver)
        backoff.note(.unreachable, of: "b")
        #expect(backoff.failureCount == 2)
        backoff.note(.accepted(), of: "a")
        #expect(backoff.nextSend == .distantPast && backoff.isOver)
        #expect(backoff.failureCount == 0)
    }

    @Test @MainActor func durableDelivery() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let root = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let host = try Identity()
        let phone = try Identity()
        let channel = Data(count: 16)
        let state = RelayState(
            origin: "https://relay.example",
            channel: channel,
            kid: phone.keys.kid.relayHex,
            signing: host.keys.signing,
            receiving: host.keys.receiving
        )
        let device = try RelayDevice(folder: root, state: state, identity: phone)
        let receipt = Receipt(id: WinkProtocol.makeID(), state: .done, reply: "ok")
        let bytes = try host.seal(
            WinkProtocol.encoder().encode(receipt),
            kind: .receipt,
            state: 2,
            channel: channel,
            id: WinkProtocol.makeID(),
            about: receipt.id,
            recipients: [phone.keys]
        )
        await device.foreground(false)
        await device.connect { _ in false }
        do {
            try await device.keep(bytes, number: 7)
            Issue.record("acknowledged before storage")
        } catch {}
        #expect(await device.state.after == 0)
        let courier = Courier(folder: root)
        await device.connect { courier.take($0) }
        // Simulate termination after the courier wrote the receipt but before the cursor commit.
        #expect(courier.take(.receipts([receipt])))
        try await device.keep(bytes, number: 7)
        #expect(try FileManager.default.contentsOfDirectory(atPath: courier.record.folder(of: .done).path) == [receipt.id])
        let restored = try RelayDevice.restore(root, keys: .init(save: { _, _ in }, read: { _ in phone.seeds }))
        #expect(await restored.state.after == 7)
        #expect(try String(contentsOf: courier.record.file(receipt.id, in: .done), encoding: .utf8) == "ok")
        await restored.foreground(false)
        await restored.connect { _ in false }
        try await restored.keep(bytes, number: 7)
        #expect(await restored.state.seen.count == 1)
    }

    @Test
    @MainActor func aFileAcrossADroppedConnection() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        try await offlineRelay(upload: true)
    }

    @Test
    @MainActor func aTaskAcrossADroppedConnection() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        try await offlineRelay(upload: false)
    }
}

@Test func oldIDAdmission() {
    guard #available(macOS 26, iOS 26, *) else { return }
    let old = RelayFailure(status: 422, code: "id_too_old")
    #expect(old.finalOutcome(isFirstPost: true) == .refused(.init(.idTooOld, code: old.code)))
    #expect(old.finalOutcome(isFirstPost: false) == .gone)
    #expect(RelayFailure(status: 500, code: old.code).finalOutcome(isFirstPost: true) == nil)
    for code in ["unknown_response", "unexpected", "id_taken", "bad_time"] {
        let invalid = RelayFailure(status: 422, code: code)
        #expect(invalid.finalOutcome(isFirstPost: true) == .gone)
        #expect(invalid.finalOutcome(isFirstPost: false) == .gone)
    }
}

@Test func oldIDReplayAfterUploadDeletion() throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let id = WinkProtocol.makeID()
    let task = Instruction(id: id, text: "lost response")
    var flight = RelayDevice.Flight(source: task, travelled: task, wire: Data([1]))
    #expect(flight.mayHaveArrived(wasHanded: true))
    #expect(flight.mayHaveArrived(wasHanded: false))
    for (status, code) in [(400, "bad_file"), (400, "bad_time")] {
        let error = RelayFailure(status: status, code: code, now: Date().addingTimeInterval(900))
        if case .newID = error.outcome(isEdit: false, mayHaveArrived: true) {
            Issue.record("Replay would create a second task")
        }
    }
    flight.refusedBeforeAdmission = true
    let restored = try JSONDecoder().decode(RelayDevice.Flight.self, from: JSONEncoder().encode(flight))
    #expect(!restored.mayHaveArrived(wasHanded: true))
}

@Test func oldIDExpiredUploadKeepsIDAfterCap() throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let id = WinkProtocol.makeID(at: Date().addingTimeInterval(-6.5 * 86400))
    var task = Instruction(id: id, text: "After quota")
    task.attachments = [.init(name: "a.png", contentType: "image/png")]
    let reset = try #require(RelayDevice.Flight.uploadingAgain(task))
    #expect(reset.wire == nil)
    #expect(reset.travelled == task)
    #expect(!reset.mayHaveArrived(wasHanded: true))
    let bad = RelayFailure(status: 400, code: "bad_file")
    #expect(bad.outcome(isEdit: false, mayHaveArrived: false) == .gone)
    #expect(bad.outcome(isEdit: false, mayHaveArrived: true) == .gone)
    let old = RelayFailure(status: 422, code: "id_too_old")
    #expect(old.finalOutcome(isFirstPost: true) == .refused(.init(.idTooOld, code: old.code)))
}

@available(macOS 26, iOS 26, *)
extension RelayDevice {
    fileprivate func resumeFixture() { isEnrolled = true }
}

@Test func oldIDRestartBeforeCourierFailure() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let scratch = testFolder.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: scratch) }
    let task = Instruction(id: WinkProtocol.makeID(), text: "restart")
    let host = try Identity()
    let phone = try Identity()
    var state = RelayState(
        origin: "https://relay.invalid",
        channel: Data(count: 16),
        kid: phone.keys.kid.relayHex,
        signing: host.keys.signing,
        receiving: host.keys.receiving
    )
    state.handed[task.id] = .distantFuture
    let folder = scratch.appendingPathComponent(state.kid + "-post-" + task.id)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let record = folder.appendingPathComponent("flight.json")
    let flight = RelayDevice.Flight(source: task, travelled: task, wire: Data([1]))
    let error = RelayFailure(status: 422, code: "id_too_old", now: Date().addingTimeInterval(900))
    for lostReply in [false, true] {
        try JSONEncoder().encode(flight).write(to: record, options: .atomic)
        #expect(RelayDevice.FinalAnswer(contentsOf: record) == nil)
        let replay = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: record))
        let uncertain = lostReply && replay.mayHaveArrived(wasHanded: true)
        let answer = try #require(error.finalOutcome(isFirstPost: !uncertain))
        try RelayDevice.FinalAnswer(answer).save(to: record)
        // Simulate process loss before Courier consumes the answer.
        let device = try RelayDevice(folder: scratch, state: state, identity: phone)
        await device.resumeFixture()
        let restored = await device.send(task, files: [])
        #expect(restored == answer)
        if lostReply {
            #expect(restored == .gone)
        } else if case .refused(let refusal) = restored {
            #expect(refusal.reason == .idTooOld)
            #expect(refusal.resendOffset != nil)
        } else {
            Issue.record("Lost the explicit resend offer")
        }
    }
}

// The simulator has no file protection: it answers nil for every file. This one runs on a real device.
#if os(iOS) && !targetEnvironment(simulator)
@Test @MainActor func queuedFileProtection() throws {
    let fm = FileManager.default
    let root = testFolder.appendingPathComponent(UUID().uuidString)
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }
    let source = root.appendingPathComponent("capture.png")
    try Data([42]).write(to: source, options: .completeFileProtection)
    let courier = Courier(folder: root)
    let id = try #require(courier.send(text: "queue", attachments: [source]))
    let box = root.appendingPathComponent(Layout.outbox).appendingPathComponent(id)
    for name in [Layout.manifest, source.lastPathComponent] {
        let attributes = try fm.attributesOfItem(atPath: box.appendingPathComponent(name).path)
        #expect(attributes[.protectionKey] as? FileProtectionType == .completeUntilFirstUserAuthentication)
    }
}
#endif
