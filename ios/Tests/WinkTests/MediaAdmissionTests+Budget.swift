import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

// The budgets, with the envelope and every file in them.
extension MediaAdmissionTests {
    @Test func cachedURLSizeCannotHideTheLastByteBeforeReservation() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("cached.png")
        let bytes = SealedFile.plainByteCount(ofSealed: 5_000_000)
        try Data(count: bytes).write(to: image)
        let item = try Instruction(text: "cached", attachments: [attachment(image)])
        #expect(item.attachments?.first?.size == bytes)
        let handle = try FileHandle(forWritingTo: image)
        try handle.seekToEnd()
        try handle.write(contentsOf: Data([1]))
        try handle.close()
        #expect(await device.send(item, files: [image]) == .refused(Refusal.MediaError.size.refusal))
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
    }

    @Test(arguments: [String(repeating: "👩‍💻", count: 280), String(repeating: "👨‍👩‍👧‍👦", count: 200)])
    func declinedWireMustPassTextLimitButUncertainWireIsReplayed(text: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        guard case .accepted = await device.send(Instruction(text: text), files: []) else {
            Issue.record("Exact text boundary refused")
            return
        }
        let item = Instruction(text: text + "x")
        let over = Outcome.refused(.init(.cannotSeal, code: "text_too_long"))
        #expect(await device.send(item, files: []) == over)
        let scratch = await folder.appendingPathComponent(device.state.kid + "-post-" + item.id)
        let record = scratch.appendingPathComponent("flight.json")
        let wire = try await device.identity.seal(
            WinkProtocol.encoder().encode(item),
            kind: .instruction,
            channel: device.state.channel,
            id: item.id,
            about: nil,
            recipients: [device.host],
            files: []
        )
        var flight = RelayDevice.Flight(source: item, travelled: item, wire: wire)
        try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
        try JSONEncoder().encode(flight).write(to: record)
        guard case .accepted = await device.send(item, files: []) else {
            Issue.record("Lost exact replay")
            return
        }
        #expect(MediaFixture.calls.withLock { $0.envelopes.last } == wire)
        flight.refusedBeforeAdmission = true
        try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
        try JSONEncoder().encode(flight).write(to: record)
        #expect(await device.send(item, files: []) == over)
        #expect(MediaFixture.calls.withLock { $0.envelopes.count } == 2)
    }

    @Test func envelopeAndEveryScreenshotCountBeforeReservation() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let images = ["a.png", "b.png"].map { folder.appendingPathComponent($0) }
        for image in images { try Data(count: SealedFile.plainByteCount(ofSealed: 2_500_000)).write(to: image) }
        let item = try Instruction(text: "two", attachments: images.map(attachment))
        #expect(await device.send(item, files: images) == .refused(Refusal.MediaError.size.refusal))
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
    }

    #if os(macOS) // On iOS the proxy uses RelayPartUploader, exercised separately.
    @Test func partQuotaBecomesADailyFileLimit() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("shot.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "quota", attachments: [attachment(image)])
        MediaFixture.calls.withLock { $0.quota = true }
        let start = Date()
        let result = await device.send(item, files: [image])
        #expect(MediaFixture.calls.withLock { $0.requests } == ["POST files", "PUT part"])
        guard case .refused(let r) = result else {
            Issue.record("Lost quota explanation")
            return
        }
        #expect(r.reason == .overCap && r.cap == .files && r.code == "file_budget")
        let retry = try #require(r.retryAt)
        #expect(retry > start && retry.timeIntervalSinceNow <= 86400)
        #expect(retry.timeIntervalSince1970.truncatingRemainder(dividingBy: 86400) == 0)
        #expect(try Data(contentsOf: image) == Data([1]))
        guard case .accepted = await device.send(Instruction(text: "after"), files: []) else {
            Issue.record("Text-only send blocked by a rejected attachment")
            return
        }
    }
    #endif

    @Test func refusedMediaWireRechecksTheEnvelopeButUncertainReplayKeepsItsBytes() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let size = SealedFile.plainByteCount(ofSealed: 5_000_000)
        let item = Instruction(text: "old", attachments: [.init(name: "old.png", contentType: "image/png", size: size)])
        let scratch = await folder.appendingPathComponent(device.state.kid + "-post-" + item.id)
        let record = scratch.appendingPathComponent("flight.json")
        let declaration = try RelayDevice.Declaration(bytes: size, mediaType: .screenshot, durationMs: nil)
        let file = Instruction.Attachment.File(
            id: String(repeating: "1", count: 32),
            key: String(repeating: "2", count: 64),
            sha256: String(repeating: "3", count: 64),
            size: declaration.size
        )
        var travelled = item
        travelled.attachments?[0].file = file
        let entry = try FileEntry(id: Data(relayHex: file.id), size: UInt64(file.size), recording: false)
        let wire = try await device.identity.seal(
            WinkProtocol.encoder().encode(travelled),
            kind: .instruction,
            channel: device.state.channel,
            id: item.id,
            recipients: [device.host],
            files: [entry]
        )
        var flight = RelayDevice.Flight(source: item, travelled: travelled, wire: wire, declarations: [file.id: declaration])
        try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
        try JSONEncoder().encode(flight).write(to: record)
        guard case .accepted = await device.send(item, files: []) else {
            Issue.record("Lost exact replay")
            return
        }
        flight.refusedBeforeAdmission = true
        try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
        try JSONEncoder().encode(flight).write(to: record)
        #expect(await device.send(item, files: []) == .refused(Refusal.MediaError.size.refusal))
        #expect(MediaFixture.calls.withLock { $0.envelopes } == [wire])
        #expect(MediaFixture.calls.withLock { $0.reservations.isEmpty })
    }

    @Test func exactScreenshotBudgetIncludesTheRealSignedEnvelope() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let url = folder.appendingPathComponent("edge.png")
        let file = Instruction.Attachment.File(
            id: String(repeating: "1", count: 32),
            key: String(repeating: "2", count: 64),
            sha256: String(repeating: "3", count: 64),
            size: 5_000_000
        )
        let example = Instruction(
            text: "edge",
            attachments: [
                .init(name: "edge.png", contentType: "image/png", size: SealedFile.plainByteCount(ofSealed: file.size), file: file)
            ]
        )
        let entry = try FileEntry(id: Data(relayHex: file.id), size: UInt64(file.size), recording: false)
        let wire = try await device.identity.seal(
            WinkProtocol.encoder().encode(example),
            kind: .instruction,
            channel: device.state.channel,
            id: example.id,
            recipients: [device.host],
            files: [entry]
        )
        let exact = SealedFile.plainByteCount(ofSealed: 5_000_000 - wire.count)
        try Data(count: exact + 1).write(to: url)
        let over = try Instruction(text: "edge", attachments: [attachment(url)])
        #expect(await device.send(over, files: [url]) == .refused(Refusal.MediaError.size.refusal))
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
        try Data(count: exact).write(to: url)
        let item = Instruction(
            text: "edge",
            attachments: [
                .init(name: "edge.png", contentType: "image/png", size: exact)
            ]
        )
        guard case .accepted = await device.send(item, files: [url]) else {
            Issue.record("Exact budget refused")
            return
        }
        let sent = try #require(MediaFixture.calls.withLock { $0.envelopes.first })
        let reservation = try #require(MediaFixture.calls.withLock { $0.reservations.first })
        let declaration = try JSONDecoder().decode(RelayDevice.Declaration.self, from: reservation)
        #expect(sent.count + declaration.size == 5_000_000)
    }
}

@available(macOS 26, iOS 26, *)
extension RelayDevice {
    fileprivate func allowNextEnvelope() {
        nextEnvelope = .distantPast
        backoff.end()
    }

    fileprivate func stopAcceptingCompressedFiles() {
        state.handles.winkTransfer = nil
        simulatePresence(age: 0)
    }
}

extension MediaAdmissionTests {
    @Test(arguments: ["denied", "expired", "uncertain"])
    func theSameFilenameAndLengthDoNotIdentifyTheOriginalAttachment(_ stage: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("same.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "first", attachments: [attachment(image)])
        MediaFixture.calls.withLock {
            $0.sendDenials = stage == "uncertain" ? [(503, "busy")] : [(429, "rate_limited")]
            if stage == "expired" { $0.sendDenials.append((400, "bad_file")) }
        }
        _ = await device.submit(item, files: [image], isEdit: false)
        if stage == "expired" {
            await device.allowNextEnvelope()
            _ = await device.submit(item, files: [image], isEdit: false)
        }
        let before = MediaFixture.calls.withLock { $0 }
        try Data([2]).write(to: image)
        #expect(try attachment(image) == item.attachments?.first)
        await device.allowNextEnvelope()
        let result = await device.submit(item, files: [image], isEdit: false)
        let after = MediaFixture.calls.withLock { $0 }
        if stage == "uncertain" {
            guard case .accepted = result else {
                Issue.record("Lost exact replay")
                return
            }
            #expect(after.envelopes.count == 2 && after.envelopes[0] == after.envelopes[1])
        } else {
            #expect(result == .refused(Refusal.MediaError.invalid.refusal))
            #expect(after.requests == before.requests)
        }
        #expect(after.reservations.count == 1)
    }

    @Test(arguments: [true, false])
    func onlyACertainRefusalAllowsRepackingTheSameOriginalWhenTheHostChanges(_ denied: Bool) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture(negotiated: true)
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let note = try audio(seconds: 2)
        let handle = try FileHandle(forWritingTo: note)
        try handle.seekToEnd()
        var size = UInt32(65_544).bigEndian
        try handle.write(contentsOf: withUnsafeBytes(of: &size) { Data($0) } + Data("free".utf8))
        try handle.write(contentsOf: Data(count: 65_536))
        try handle.close()
        let item = try Instruction(text: "sound", attachments: [attachment(note)])
        MediaFixture.calls.withLock { $0.sendDenials = denied ? [(429, "rate_limited")] : [(503, "busy")] }
        _ = await device.submit(item, files: [note], isEdit: false)
        let path = device.flightFolder(of: item.id, isEdit: false).appendingPathComponent("flight.json")
        let flight = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: path))
        try #require(flight.travelled.attachments?.first?.file?.transfer == "wnkt1")
        await device.stopAcceptingCompressedFiles()
        await device.allowNextEnvelope()
        let result = await device.submit(item, files: [note], isEdit: false)
        let after = MediaFixture.calls.withLock { $0 }
        if denied {
            guard case .accepted(let sent, _) = result else {
                Issue.record("The original could still go")
                return
            }
            #expect(sent?.attachments?.first?.file?.transfer == nil)
            #expect(try after.envelopes.map { try Envelope($0).id } == [item.id, item.id])
            #expect(after.reservations.count == 2)
        } else {
            #expect(after.envelopes.count == 1 && after.reservations.count == 1)
            #expect(try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: path)).wire == flight.wire)
        }
    }

    @Test(arguments: ["suspended", "inactive", "rate_limited", "over_cap"])
    func aRejectedFirstEnvelopeCanRenewAnExpiredReservation(_ code: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("capture.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "original", attachments: [attachment(image)])
        MediaFixture.calls.withLock { $0.sendDenials = [(code == "inactive" ? 403 : 429, code), (400, "bad_file")] }
        let one = await device.submit(item, files: [image], isEdit: false)
        if code == "inactive" || code == "suspended" {
            try #require(one == .unreachable)
            try await device.authorize(recheck: true)
        }
        let path = device.flightFolder(of: item.id, isEdit: false).appendingPathComponent("flight.json")
        let flight = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: path))
        #expect(flight.refusedBeforeAdmission == true)
        await device.allowNextEnvelope()
        let two = await device.submit(item, files: [image], isEdit: false)
        let sent = MediaFixture.calls.withLock { $0.envelopes }
        try #require(sent.count == 2 && sent[0] == sent[1])
        #expect(two != .gone)
        try #require(fm.fileExists(atPath: path.path))
        await device.allowNextEnvelope()
        let three = await device.submit(item, files: [image], isEdit: false)
        guard case .accepted = three else {
            Issue.record("Did not reupload")
            return
        }
        let calls = MediaFixture.calls.withLock { $0 }
        #expect(calls.reservations.count == 2)
        #expect(try calls.envelopes.map { try Envelope($0).id } == [item.id, item.id, item.id])
    }

    @Test(arguments: ["inactive", "suspended", "rate_limited"])
    func aDenialAfterAnUncertainAttemptDoesNotProveTheEnvelopeNeverArrived(_ code: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let item = Instruction(text: "Possibly received")
        MediaFixture.calls.withLock { $0.sendDenials = [(503, "busy"), (code == "inactive" ? 403 : 429, code)] }
        _ = await device.submit(item, files: [], isEdit: false)
        await device.allowNextEnvelope()
        _ = await device.submit(item, files: [], isEdit: false)
        let path = device.flightFolder(of: item.id, isEdit: false).appendingPathComponent("flight.json")
        let flight = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: path))
        #expect(flight.refusedBeforeAdmission != true)
        let sent = MediaFixture.calls.withLock { $0.envelopes }
        #expect(sent.count == 2 && sent[0] == sent[1])
    }

    @Test func aBlockBetweenPartsStopsTheNextPartBeforeItsUpload() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        try await device.checkCanGoOn()
        await device.block(for: "inactive", until: nil)
        await #expect(throws: CancellationError.self) { try await device.checkCanGoOn() }
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
    }

    #if os(macOS)
    // On iOS a same-origin part uses the system's background session, tested in RelayPartTests.
    @Test(arguments: ["inactive", "suspended"])
    func aRefusalByTheRelayDuringAnUploadStopsTheDevice(_ code: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("capture.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "original", attachments: [attachment(image)])
        MediaFixture.calls.withLock {
            $0.sameOrigin = true
            $0.partDenial = (code == "inactive" ? 403 : 429, code)
        }
        let one = await device.submit(item, files: [image], isEdit: false)
        #expect(MediaFixture.calls.withLock { $0.requests } == ["POST files", "PUT part"])
        #expect(one == .unreachable)
        #expect(await device.blockedUntil > .now)
        #expect(await device.token == nil)
        #expect(await !device.canSend)
    }
    #endif
}
