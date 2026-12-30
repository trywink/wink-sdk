import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

// What goes on, or is made again, after a cut or a refusal.
extension MediaAdmissionTests {
    @Test func invalidSavedDeclarationCannotResume() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("capture.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "mismatch", attachments: [attachment(image)])
        let scratch = await folder.appendingPathComponent(device.state.kid + "-post-" + item.id)
        let part = scratch.appendingPathComponent("0")
        try fm.createDirectory(at: part, withIntermediateDirectories: true)
        let file = Instruction.Attachment.File(id: String(repeating: "a", count: 32), key: "key", sha256: "hash", size: 17)
        let upload = try RelayDevice.Upload(
            file: file,
            tags: ["etag"],
            partSize: 5_242_880,
            declaration: .init(bytes: 1, mediaType: .video, durationMs: 1)
        )
        try JSONEncoder().encode(upload).write(to: part.appendingPathComponent("parts.json"))
        #expect(await device.send(item, files: [image]) == .refused(Refusal.MediaError.invalid.refusal))
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
    }

    @Test(arguments: [true, false])
    func anEditKeepsTheFileItHasAndUploadsOnlyTheNewOne(resumeFirst: Bool) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let old = folder.appendingPathComponent("prior.png")
        let new = folder.appendingPathComponent("new.png")
        try Data([1]).write(to: old)
        try Data([2]).write(to: new)
        let item = try Instruction(text: "first", attachments: [attachment(old)])
        guard case .accepted(let sent, _) = await device.send(item, files: [old]) else {
            Issue.record("The first send failed")
            return
        }
        var edited = try #require(sent)
        edited.text = "changed"
        edited.attachments?.append(try attachment(new))
        if resumeFirst {
            let scratch = await folder.appendingPathComponent(device.state.kid + "-edit-" + item.id)
            let part = scratch.appendingPathComponent("1")
            try fm.createDirectory(at: part, withIntermediateDirectories: true)
            let pending = Instruction.Attachment.File(id: String(repeating: "a", count: 32), key: "key", sha256: "hash", size: 17)
            let upload = try RelayDevice.Upload(
                file: pending,
                tags: [],
                partSize: 5_242_880,
                declaration: .init(bytes: 1, mediaType: .screenshot, durationMs: nil)
            )
            try Data(count: 17).write(to: part.appendingPathComponent("ciphertext"))
            try JSONEncoder().encode(upload).write(to: part.appendingPathComponent("parts.json"))
        }
        guard case .accepted(let saved, _) = await device.edit(edited, files: [new]) else {
            Issue.record("The edit failed")
            return
        }
        let calls = MediaFixture.calls.withLock { $0 }
        let upload = ["POST files", "PUT part", "POST complete"]
        let refusedHalfWay = resumeFirst ? ["GET upload"] : []
        #expect(calls.requests == upload + ["POST envelopes"] + refusedHalfWay + upload + ["PUT envelope"])
        let envelopes = try calls.envelopes.map { try Envelope($0) }
        try #require(envelopes.count == 2 && envelopes[1].files.count == 2)
        #expect(envelopes.allSatisfy { $0.id == item.id })
        #expect(envelopes[1].files[0].id == envelopes[0].files[0].id)
        #expect(saved?.text == edited.text && saved?.id == item.id)
        #expect(try Data(contentsOf: old) == Data([1]))
        #expect(try Data(contentsOf: new) == Data([2]))
    }

    @Test func anEnvelopeRefusedWhenItIsRepeatedEndsThere() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("prior.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "keep me", attachments: [attachment(image)])
        guard case .accepted(let sent, _) = await device.send(item, files: [image]) else {
            Issue.record("The first send failed")
            return
        }
        let envelope = try #require(MediaFixture.calls.withLock { $0.envelopes.first })
        let scratch = await folder.appendingPathComponent(device.state.kid + "-post-" + item.id)
        let flight = RelayDevice.Flight(source: item, travelled: try #require(sent), wire: envelope)
        try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
        try JSONEncoder().encode(flight).write(to: scratch.appendingPathComponent("flight.json"))
        MediaFixture.calls.withLock { $0.rejectEnvelopes = 1 }

        #expect(await device.send(item, files: [image]) == .refused(Refusal.MediaError.invalid.refusal))

        let restarted = try await RelayDevice(folder: folder, state: device.state, identity: device.identity, session: device.session)
        await restarted.enableMediaFixture()
        #expect(await restarted.send(item, files: [image]) == .refused(Refusal.MediaError.invalid.refusal))
        let calls = MediaFixture.calls.withLock { $0 }
        #expect(calls.requests == ["POST files", "PUT part", "POST complete", "POST envelopes", "POST envelopes"])
        #expect(calls.envelopes == [envelope, envelope])
        #expect(try Data(contentsOf: image) == Data([1]))
    }

    @Test(arguments: [true, false])
    func anUploadRefusedHalfWayIsMadeAgain(completedParts: Bool) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("prior.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "pending", attachments: [attachment(image)])
        let scratch = await folder.appendingPathComponent(device.state.kid + "-post-" + item.id)
        let part = scratch.appendingPathComponent("0")
        try fm.createDirectory(at: part, withIntermediateDirectories: true)
        let old = Instruction.Attachment.File(id: String(repeating: "a", count: 32), key: "key", sha256: "hash", size: 17)
        let declaration = try RelayDevice.Declaration(bytes: 1, mediaType: .screenshot, durationMs: nil)
        let upload = RelayDevice.Upload(file: old, tags: completedParts ? ["etag"] : [], partSize: 5_242_880, declaration: declaration)
        try Data(count: 17).write(to: part.appendingPathComponent("ciphertext"))
        try JSONEncoder().encode(upload).write(to: part.appendingPathComponent("parts.json"))
        MediaFixture.calls.withLock { $0.rejectCompletion = completedParts }
        guard case .accepted(let renewed, _) = await device.send(item, files: [image]) else {
            Issue.record("Pending upload could not be renewed")
            return
        }
        #expect(renewed?.id == item.id)
        #expect(renewed?.attachments?.first?.file?.id != old.id)
        let calls = MediaFixture.calls.withLock { $0 }
        #expect(
            calls.requests == [
                completedParts ? "POST complete" : "GET upload",
                "POST files", "PUT part", "POST complete", "POST envelopes",
            ]
        )
        #expect(try JSONDecoder().decode(RelayDevice.Declaration.self, from: #require(calls.reservations.first)) == declaration)
    }

    @Test func newUploadRejectedAtEnvelopeIsTerminalWithoutRenewal() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("new.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "fresh", attachments: [attachment(image)])
        MediaFixture.calls.withLock { $0.rejectEnvelopes = 2 }
        for _ in 0..<2 {
            #expect(await device.send(item, files: [image]) == .refused(Refusal.MediaError.invalid.refusal))
        }
        #expect(MediaFixture.calls.withLock { $0.requests } == ["POST files", "PUT part", "POST complete", "POST envelopes"])
        #expect(try Data(contentsOf: image) == Data([1]))
    }

    @Test(arguments: [-1, 0, 16, 18])
    func brokenPartialTransferRebuildsFromIntactOriginal(savedSize: Int) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("prior.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "interrupted", attachments: [attachment(image)])
        let part = await folder.appendingPathComponent(device.state.kid + "-post-" + item.id + "/0")
        try fm.createDirectory(at: part, withIntermediateDirectories: true)
        let old = Instruction.Attachment.File(id: String(repeating: "a", count: 32), key: "key", sha256: "hash", size: 17)
        let declaration = try RelayDevice.Declaration(bytes: 1, mediaType: .screenshot, durationMs: nil)
        let upload = RelayDevice.Upload(file: old, tags: [], partSize: 5_242_880, declaration: declaration)
        try JSONEncoder().encode(upload).write(to: part.appendingPathComponent("parts.json"))
        if savedSize >= 0 { try Data(count: savedSize).write(to: part.appendingPathComponent("ciphertext")) }
        guard case .accepted(let renewed, _) = await device.send(item, files: [image]) else {
            Issue.record("Could not recover a damaged partial transfer")
            return
        }
        #expect(renewed?.id == item.id)
        #expect(renewed?.attachments?.first?.file?.id != old.id)
        #expect(MediaFixture.calls.withLock { $0.requests } == ["POST files", "PUT part", "POST complete", "POST envelopes"])
        #expect(try Data(contentsOf: image) == Data([1]))
    }
}
