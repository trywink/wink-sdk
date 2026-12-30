@preconcurrency import AVFoundation
import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

/// What a task may weigh and last, checked before anything of it leaves.
@Suite(.serialized) struct MediaAdmissionTests {
    let folder = testFolder.appendingPathComponent(UUID().uuidString)
    let fm = FileManager.default

    @available(macOS 26, iOS 26, *)
    func fixture(negotiated: Bool = false) async throws -> RelayDevice {
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        MediaFixture.calls.withLock { $0 = MediaFixture.Calls() }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MediaFixture.self]
        let host = try Identity()
        let phone = try Identity()
        var state = RelayState(
            origin: "https://relay.invalid",
            channel: Data(count: 16),
            kid: phone.keys.kid.relayHex,
            signing: host.keys.signing,
            receiving: host.keys.receiving
        )
        state.presence = Date() // Without `winkTransfer`, nothing is compressed.
        state.attendance = .init(at: Date(), attended: true)
        if negotiated { state.handles.winkTransfer = 1 }
        let device = try RelayDevice(folder: folder, state: state, identity: phone, session: URLSession(configuration: config))
        await device.enableMediaFixture()
        return device
    }

    @Test func limitsIncludeAllSealingTags() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        for (kind, limit) in [(WinkMedia.Kind.video, 8_000_000), (.audio, 1_000_000), (.screenshot, 5_000_000)] {
            let duration = kind == .screenshot ? nil : 45_000
            let plain = SealedFile.plainByteCount(ofSealed: limit)
            let accepted = try RelayDevice.Declaration(bytes: plain, mediaType: kind, durationMs: duration)
            #expect(accepted.size == limit)
            #expect(accepted.recording == (kind == .video))
            try accepted.validate(for: kind, sealedBytes: limit)
            #expect(SealedFile.sealedByteCount(ofPlain: plain + 1) == limit + 1)
            do {
                _ = try RelayDevice.Declaration(bytes: plain + 1, mediaType: kind, durationMs: duration)
                Issue.record("Accepted one extra byte")
            } catch let failure as RelayFailure {
                #expect(failure.status == 413 && failure.code == "file_too_large")
            }
        }
        #expect(throws: RelayFailure.self) { try RelayDevice.Declaration(bytes: .max, mediaType: .screenshot, durationMs: nil) }
        #expect(throws: RelayFailure.self) { try RelayDevice.Declaration(bytes: 1, mediaType: .screenshot, durationMs: 1) }
        #expect(throws: RelayFailure.self) { try RelayDevice.Declaration(bytes: 1, mediaType: .audio, durationMs: nil) }
        #expect(throws: RelayFailure.self) { try RelayDevice.Declaration(bytes: 1, mediaType: .video, durationMs: 0) }
        #expect(throws: RelayFailure.self) { try RelayDevice.Declaration(bytes: 1, mediaType: .video, durationMs: 45_001) }
    }

    @Test func exactTimeBeforeRounding() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        for time in [CMTime.invalid, .zero, .negativeInfinity, .positiveInfinity, .indefinite, CMTime(value: -1, timescale: 1)] {
            #expect(throws: RelayFailure.self) { try WinkMedia.milliseconds(time) }
        }
        #expect(try WinkMedia.milliseconds(CMTime(value: 1, timescale: 48_000)) == 1)
        #expect(try WinkMedia.milliseconds(CMTime(value: 2_159_999, timescale: 48_000)) == 45_000)
        #expect(try WinkMedia.milliseconds(CMTime(value: 2_160_000, timescale: 48_000)) == 45_000)
        do {
            _ = try WinkMedia.milliseconds(CMTime(value: 2_160_001, timescale: 48_000))
            Issue.record("Accepted an extra sample")
        } catch let failure as RelayFailure {
            #expect(failure.status == 413 && failure.code == "media_too_long")
        }
    }

    @Test func longerAudioTrackOrDelayedEndWinsOverContainer() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let container = CMTime(value: 44_985, timescale: 1_000)
        let video = CMTimeRange(start: .zero, duration: container)
        let voice = CMTimeRange(start: .zero, duration: CMTime(value: 45_010, timescale: 1_000))
        let boundary = CMTimeRange(start: CMTime(value: 15, timescale: 1_000), duration: container)
        let late = CMTimeRange(start: CMTime(value: 16, timescale: 1_000), duration: container)
        #expect(try WinkMedia.durationMs(container: container, tracks: [video, boundary]) == 45_000)
        for tracks in [[voice], [video, voice], [video, late]] {
            do {
                _ = try WinkMedia.durationMs(container: container, tracks: tracks)
                Issue.record("The shorter container concealed a long track")
            } catch let failure as RelayFailure {
                #expect(failure.status == 413 && failure.code == "media_too_long")
            }
        }
    }

    @Test func mediaCannotBecomeGenericWhenUnreadable() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        for (name, kind) in [
            ("clip.mp4", WinkMedia.Kind.video), ("clip.MOV", .video), ("voice.m4a", .audio),
            ("clip.webm", .video), ("voice.ogg", .audio), ("voice.wav", .audio), ("image.PNG", .screenshot), ("image.heic", .screenshot),
            ("image.jpeg", .screenshot),
        ] {
            #expect(try WinkMedia.Kind(name: name, contentType: Instruction.Attachment.contentType(forName: name)) == kind)
        }
        #expect(throws: RelayFailure.self) { try WinkMedia.Kind(name: "voice.m4a", contentType: "text/plain") }
    }

    @Test func actualPostAndEnvelopeAgreeForMixedTask() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let video = try await movie()
        let note = try audio(seconds: 2)
        let image = folder.appendingPathComponent("capture.png")
        let log = folder.appendingPathComponent("log.txt")
        try Data([1]).write(to: image)
        try Data("log".utf8).write(to: log)
        for name in ["log.txt", "data.json", "opaque.bin"] {
            #expect(throws: RelayFailure.self) {
                try WinkMedia.Kind(name: name, contentType: Instruction.Attachment.contentType(forName: name))
            }
        }
        let files = [video, note, image]
        let item = try Instruction(text: "mixed", attachments: files.map(attachment), recording: .init(kind: "screen", duration: 85))
        guard case .accepted(let sent, _) = await device.send(item, files: files) else {
            Issue.record("Mixed task failed")
            return
        }
        #expect(sent?.attachments?[0].file?.videoTransfer == .init(codec: .original, originalReason: .incompatible))
        #expect(sent?.attachments?[1].file?.videoTransfer == nil)
        #expect(sent?.attachments?[2].file?.videoTransfer == nil)
        let calls = MediaFixture.calls.withLock { $0 }
        let envelope = try Envelope(#require(calls.envelopes.first))
        try #require(calls.reservations.count == 3 && envelope.files.count == 3)
        for (i, type) in ["video", "audio", "screenshot"].enumerated() {
            let json = try #require(JSONSerialization.jsonObject(with: calls.reservations[i]) as? [String: Any])
            #expect(json["mediaType"] as? String == type)
            #expect(json["videoTransfer"] == nil)
            #expect(json["size"] as? Int == SealedFile.sealedByteCount(ofPlain: try #require(item.attachments?[i].size)))
            #expect(json["size"] as? UInt64 == envelope.files[i].size)
            #expect(json["recording"] as? Bool == (i == 0))
            #expect(envelope.files[i].recording == (i == 0))
            if i < 2 {
                let expected = try await WinkMedia.durationMs(of: files[i], kind: i == 0 ? .video : .audio)
                #expect(json["durationMs"] as? Int == expected)
                #expect(expected != 85_000)
            } else {
                #expect(!json.keys.contains("durationMs"))
            }
        }
    }

    @Test(arguments: [1_000_000, 41_000_000, 11_999_000])
    func videoWaitsForFreshTransferPresence(bytes: Int) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture(negotiated: true)
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let clip = try await movie(seconds: 44)
        // A sparse free atom keeps the MP4 playable and the encoded timeline intact.
        let handle = try FileHandle(forWritingTo: clip)
        var atom = UInt32(bytes - Int(try handle.seekToEnd())).bigEndian
        try handle.write(contentsOf: withUnsafeBytes(of: &atom) { Data($0) } + Data("free".utf8))
        try handle.truncate(atOffset: UInt64(bytes))
        try handle.close()
        let item = try Instruction(text: "clip", attachments: [attachment(clip)])
        await device.simulatePresence(age: 86_401, clock: 86_401)
        let asked = Date()
        guard case .refused(let delay) = await device.send(item, files: [clip]) else {
            Issue.record("Missing draft retry")
            return
        }
        #expect(delay.code == Refusal.Code.waitingForVideoPresence)
        #expect(try #require(delay.retryAt) > asked)
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
        #expect(await device.canSend)
        await device.simulatePresence(age: 0, clock: -600)
        guard case .accepted(let sent, _) = await device.send(item, files: [clip]) else {
            Issue.record("Fresh presence did not unblock compression")
            return
        }
        let calls = MediaFixture.calls.withLock { $0 }
        let body = try #require(calls.reservations.first)
        let posted = try JSONDecoder().decode(RelayDevice.Declaration.self, from: body)
        let wire = try #require(calls.envelopes.first)
        #expect(posted.size + wire.count <= 8_000_000)
        let decision = try #require(sent?.attachments?.first?.file?.videoTransfer)
        #expect(decision.codec == .hevc || decision.codec == .h264)
        #expect(decision.originalReason == nil)
        #expect((decision.hevcFailure != nil) == (decision.codec == .h264))
        #expect(try #require(JSONSerialization.jsonObject(with: body) as? [String: Any])["videoTransfer"] == nil)
        #expect(sent?.attachments?.first?.file?.sourceSize == bytes)
        #expect(sent?.attachments?.first?.file?.transfer == nil)
        #expect(try clip.resourceValues(forKeys: [.fileSizeKey]).fileSize == bytes)
    }

    @Test func videoBudgetIncludesEnvelopeAndHonorsTheRelaysRefusal() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let wire = 4096
        for total in [7_999_998, 7_999_999, 8_000_000] {
            let size = total - wire
            let declaration = try RelayDevice.Declaration(
                bytes: SealedFile.plainByteCount(ofSealed: size),
                mediaType: .video,
                durationMs: 44_042
            )
            let item = Instruction(
                text: "clip",
                attachments: [
                    .init(name: "clip.mp4", contentType: "video/mp4", size: SealedFile.plainByteCount(ofSealed: size))
                ]
            )
            let file = Instruction.Attachment.File(
                id: String(repeating: "1", count: 32),
                key: String(repeating: "2", count: 64),
                sha256: String(repeating: "3", count: 64),
                size: size
            )
            var flight = RelayDevice.Flight(source: item, travelled: item)
            try flight.attach(file, at: 0, declaration: declaration)
            try flight.checkLimits(envelopeByteCount: wire)
            if total == 8_000_000 {
                #expect(throws: RelayFailure.self) { try flight.checkLimits(envelopeByteCount: wire + 1) }
            }
            #expect(
                WinkMedia.tooLarge.outcome(isEdit: false, mayHaveArrived: false)
                    == .refused(Refusal.MediaError.size.refusal)
            )
        }
    }

    @Test(arguments: [30, 44, 45])
    func videoAtTheTimeBoundaryIsMeasuredAfterReduction(seconds: Int) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture(negotiated: true)
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let video = try await movie(seconds: seconds)
        #expect(try await WinkMedia.durationMs(of: video, kind: .video) == seconds * 1000)
        let scratch = folder.appendingPathComponent("prepared")
        try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
        let upload = try await device.prepareUpload(of: video, contentType: "video/mp4", in: scratch)
        defer { upload.media?.cleanup() }
        let measured = try await WinkMedia.durationMs(of: upload.source, kind: .video)
        #expect(upload.declaration.durationMs == measured)
        let actual = try #require(measured)
        #expect(actual <= 45_000)
        #expect(abs(actual - seconds * 1000) <= 100)
        #expect(upload.declaration.recording)
        #expect(upload.declaration.mediaType == .video)
    }

    @Test func wnktChecksPacketSizeAndUnderlyingM4ADuration() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture(negotiated: true)
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let note = try audio(seconds: 2)
        // An ordinary free-space atom makes the source larger than the audio limit.
        let handle = try FileHandle(forWritingTo: note)
        try handle.seekToEnd()
        var size = UInt32(1_000_008).bigEndian
        try handle.write(contentsOf: withUnsafeBytes(of: &size) { Data($0) } + Data("free".utf8))
        try handle.write(contentsOf: Data(count: 1_000_000))
        try handle.close()
        let original = try Data(contentsOf: note)
        let item = try Instruction(text: "audio", attachments: [attachment(note)])
        guard case .accepted(let travelled, _) = await device.send(item, files: [note]) else {
            Issue.record("Rejected a compressed note that fits")
            return
        }
        let uploaded = try #require(travelled?.attachments?.first?.file)
        let data = try #require(MediaFixture.calls.withLock { $0.reservations.first })
        let declaration = try JSONDecoder().decode(RelayDevice.Declaration.self, from: data)
        #expect(uploaded.transfer == "wnkt1")
        #expect(uploaded.size == declaration.size)
        #expect(declaration.size <= 1_000_000 && original.count > 1_000_000)
        #expect(declaration.mediaType == .audio && !declaration.recording)
        #expect(try await WinkMedia.durationMs(of: note, kind: .audio) == declaration.durationMs)
        #expect(try Data(contentsOf: note) == original)
    }

    @Test func invalidMixedTaskNeverReservesAnEarlierFile() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("capture.png")
        try Data([1]).write(to: image)
        let note = try audio(seconds: 60, extraFrames: 160)
        let clip = try await movie(seconds: 91)
        let invalid = folder.appendingPathComponent("broken.mp4")
        try Data([1, 2, 3]).write(to: invalid)
        let tooBig = folder.appendingPathComponent("large.png")
        let bytes = SealedFile.plainByteCount(ofSealed: 5_000_000) + 1
        try Data(count: bytes).write(to: tooBig)
        for (file, error) in [(note, Refusal.MediaError.duration), (clip, .duration), (invalid, .invalid), (tooBig, .size)] {
            let item = try Instruction(text: "mixed", attachments: [attachment(image), attachment(file)])
            let result = await device.send(item, files: [image, file])
            #expect(result == .refused(error.refusal))
            #expect(fm.fileExists(atPath: file.path))
        }
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
    }

    @Test func cancellationBeforeReservationLeavesTheDraftRetryable() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let note = try audio(seconds: 1)
        let item = try Instruction(text: "interrupted", attachments: [attachment(note)])
        let interrupted = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return await device.submit(item, files: [note], isEdit: false)
        }
        #expect(await interrupted.value == .unreachable)
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
        guard case .accepted = await device.submit(item, files: [note], isEdit: false) else {
            Issue.record("Cancelled media could not be retried")
            return
        }
        #expect(MediaFixture.calls.withLock { $0.reservations.count } == 1)
    }

    @Test func permanentRelayRejectionIgnoresRetryAtAndSurvivesProcessLoss() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("capture.png")
        try Data([1]).write(to: image)
        for error in [Refusal.MediaError.duration, .size, .invalid] {
            MediaFixture.calls.withLock { $0.rejection = error.rawValue }
            let item = try Instruction(text: "rejected", attachments: [attachment(image)])
            #expect(await device.send(item, files: [image]) == .refused(error.refusal))
            let restored = try await RelayDevice(folder: folder, state: device.state, identity: device.identity, session: device.session)
            await restored.enableMediaFixture()
            #expect(await restored.send(item, files: [image]) == .refused(error.refusal))
            #expect(RelayFailure(status: 503, code: error.rawValue).outcome(isEdit: false, mayHaveArrived: false) == .unreachable)
        }
        #expect(MediaFixture.calls.withLock { $0.requests } == ["POST files", "POST files", "POST files"])
    }

    @Test func anEnvelopeInDoubtIsRepeatedAndWhatWasUploadedDoesNotGoAgain() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture()
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let image = folder.appendingPathComponent("capture.png")
        try Data([1]).write(to: image)
        let item = try Instruction(text: "in doubt", attachments: [attachment(image)])
        guard case .accepted(let accepted, _) = await device.send(item, files: [image]) else {
            Issue.record("The first send failed")
            return
        }
        let travelled = try #require(accepted)
        let uploaded = try #require(travelled.attachments?.first?.file)
        let envelope = try #require(MediaFixture.calls.withLock { $0.envelopes.first })
        let scratch = await folder.appendingPathComponent(device.state.kid + "-post-" + item.id)
        func leave(_ flight: RelayDevice.Flight) throws {
            try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
            try JSONEncoder().encode(flight).write(to: scratch.appendingPathComponent("flight.json"))
        }

        var flight = RelayDevice.Flight(source: item, travelled: travelled, wire: envelope)
        flight.declarations = [uploaded.id: try .init(bytes: 1, mediaType: .screenshot, durationMs: nil)]
        try leave(flight)
        guard case .accepted = await device.send(item, files: []) else {
            Issue.record("Lost the exact envelope")
            return
        }
        #expect(MediaFixture.calls.withLock { $0.envelopes } == [envelope, envelope])

        flight.wire = nil
        try leave(flight)
        guard case .accepted = await device.send(item, files: []) else {
            Issue.record("Lost a completed upload")
            return
        }
        #expect(MediaFixture.calls.withLock { $0.reservations.count } == 1)
    }
}

@available(iOS 26, macOS 26, *)
@Test func policyScopesDraftsTimersAndFilesToTheAuthenticatedChannel() throws {
    let custom = try JSONDecoder().decode(
        RelayPolicy.self,
        from: Data(
            """
            {"textCharacters":17,"textBytes":41,"textWireBytes":800,"video":12345,"screenshot":4321,
            "audio":987,"videoSeconds":13,"audioSeconds":11}
            """.utf8
        )
    )
    #expect(custom.isValid)
    let countdown = RelayPolicy.$current.withValue(custom) {
        #expect(UserText.remaining("a") == 16 && !UserText.accepts(String(repeating: "a", count: 18)))
        #expect(RecordingCountdown.Limit.voice.seconds == 11)
        #expect(WinkMedia.Kind.audio.maxDurationMs == 11000 && WinkMedia.Kind.video.maxBytes == 12345)
        return RecordingCountdown(.video)
    }
    #expect(countdown.limit.seconds == 13)
    #expect(RelayPolicy.current == nil)
}
