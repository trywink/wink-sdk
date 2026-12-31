import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

@MainActor @Test func multipleAttachmentsKeepOrderAndContentsThroughCourier() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let names = ["b.png", "a.mp4", "b.m4a", "a.png", "b.mp4", "a.m4a"]
    let files = names.map { scratchFile($0, $0) }
    let id = try #require(courier.send(text: "Compare", attachments: files))
    for file in files { try FileManager.default.removeItem(at: file) }
    #expect(await courier.refresh())
    let sent = try #require(await transport.sent.first)
    #expect(sent.instruction.id == id)
    #expect(sent.instruction.attachments?.map(\.name) == names)
    #expect(sent.files == Dictionary(uniqueKeysWithValues: names.map { ($0, Data($0.utf8)) }))
}

@MainActor @Test func courierEnforcesEnvelopeFileLimit() throws {
    let courier = makeCourier(nil)
    let folder = scratchFolder()
    defer { try? FileManager.default.removeItem(at: folder) }
    let files = try (0...Envelope.maxFileCount).map { index in
        let file = folder.appendingPathComponent("\(index).png")
        try Data([1]).write(to: file)
        return file
    }
    let id = try #require(courier.send(text: "At limit", attachments: Array(files.dropLast())))
    #expect(courier.record.instruction(id)?.attachments?.count == Envelope.maxFileCount)
    #expect(courier.send(text: "Over limit", attachments: files) == nil)
    #expect(courier.record.ids(in: .outbox) == [id])
}

#if os(macOS)
extension MediaAdmissionTests {
    @Test(arguments: [false, true])
    func multipleAttachmentsShareOneEnvelope(negotiated: Bool) async throws {
        guard #available(macOS 26, *) else { return }
        let device = try await fixture(negotiated: negotiated)
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let first = folder.appendingPathComponent("first.png")
        let second = folder.appendingPathComponent("second.png")
        try iPhoneCapture(width: 402, height: 874, depth: 8).write(to: first)
        try iPhoneCapture(width: 874, height: 402, depth: 8).write(to: second)
        let video = try await movie()
        let voice = try audio(seconds: 1)
        let otherVideo = folder.appendingPathComponent("other.mp4")
        let otherVoice = folder.appendingPathComponent("other.m4a")
        try fm.copyItem(at: video, to: otherVideo)
        try fm.copyItem(at: voice, to: otherVoice)
        let files = [first, video, voice, second, otherVideo, otherVoice]
        let item = try Instruction(text: "Compare", attachments: files.map(attachment))
        let outcome = await device.send(item, files: files.reversed())
        guard case .accepted(let sent, _) = outcome else {
            Issue.record("Unexpected outcome: \(outcome)")
            return
        }
        let attachments = try #require(sent?.attachments)
        #expect(attachments.map(\.name) == files.map(\.lastPathComponent))
        let ids = attachments.compactMap { $0.file?.id }
        #expect(Set(ids).count == files.count)
        let calls = MediaFixture.calls.withLock { $0 }
        #expect(calls.reservations.count == files.count)
        #expect(calls.envelopes.count == 1)
        let envelope = try Envelope(#require(calls.envelopes.first))
        #expect(envelope.files.map { $0.id.relayHex } == ids)
        #expect(envelope.files.map(\.recording) == [false, true, false, false, true, false])
    }
}
#endif

@MainActor @Test func multipleAttachmentsAllowTextEditsButRejectAmbiguousReplacement() throws {
    let courier = makeCourier(nil)
    let names = ["first.png", "second.png", "voice.m4a"]
    let id = try #require(courier.send(text: "Before", attachments: names.map { scratchFile($0, $0) }))
    #expect(courier.rewrite(id, text: "After", replacing: nil))
    let replacement = Courier.Replacement(file: scratchFile("another.png", "another"))
    #expect(!courier.rewrite(id, text: "Discarded", replacing: replacement))
    let saved = try #require(courier.record.instruction(id))
    #expect(saved.text == "After")
    #expect(saved.attachments?.map(\.name) == names)
    for name in names {
        #expect(try Data(contentsOf: courier.record.box(of: id).appendingPathComponent(name)) == Data(name.utf8))
    }
}

extension MediaAdmissionTests {
    @Test func multipleAttachmentsShareEachMediaBudget() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let wire = 4096
        for ext in ["png", "mp4", "m4a"] {
            let names = ["first." + ext, "second." + ext]
            let type = Instruction.Attachment.contentType(forName: names[0])
            let kind = try WinkMedia.Kind(name: names[0], contentType: type)
            let size = (kind.maxBytes - wire) / 2
            let bytes = SealedFile.plainByteCount(ofSealed: size)
            let declaration = try RelayDevice.Declaration(bytes: bytes, mediaType: kind, durationMs: ext == "png" ? nil : 1000)
            let item = Instruction(text: "Pair", attachments: names.map { .init(name: $0, contentType: type, size: bytes) })
            var flight = RelayDevice.Flight(source: item, travelled: item)
            for index in names.indices {
                let file = Instruction.Attachment.File(
                    id: String(repeating: String(index + 1), count: 32),
                    key: String(repeating: "2", count: 64),
                    sha256: String(repeating: "3", count: 64),
                    size: size
                )
                try flight.attach(file, at: index, declaration: declaration)
            }
            try flight.checkLimits(envelopeByteCount: wire)
            #expect(throws: RelayFailure.self) { try flight.checkLimits(envelopeByteCount: wire + 1) }
        }
    }
}
