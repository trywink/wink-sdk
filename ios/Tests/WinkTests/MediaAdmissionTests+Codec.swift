@preconcurrency import AVFoundation
import Foundation
import Testing
import WinkProtocol
import WinkTransfer
import os

@testable import Wink

// What is compressed before it goes, and what is said of it.
extension MediaAdmissionTests {
    @Test(arguments: ["audio", "screenshot"], [false, true])
    func missingOrExpiredPresenceNeverSilentlyDisablesCompression(kind: String, missing: Bool) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture(negotiated: true)
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let file: URL
        if kind == "audio" {
            file = try audio(seconds: 2)
        } else {
            file = folder.appendingPathComponent("capture.png")
            try Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!.write(
                to: file
            )
        }
        let item = try Instruction(text: "retry", attachments: [attachment(file)])
        let requests = OSAllocatedUnfairLock<[String]>(initialState: [])
        let ask = #"{"t":"presence"}"#
        await device.waitForCapabilities(missing: missing) { [weak device] text in
            let count = requests.withLock {
                $0.append(text)
                return $0.count
            }
            // The first connection drops before the computer can answer.
            if text == ask, count == 2 { await device?.simulatePresence(age: 0, clock: -600) }
        }
        let first = await device.silentSocket()
        if !missing { try await device.take(.string(#"{"t":"synced"}"#), from: first) }
        #expect(requests.withLock { $0.isEmpty })
        guard case .refused(let delay) = await device.send(item, files: [file]) else {
            Issue.record("Expected waiting for presence")
            return
        }
        #expect(delay.code == Refusal.Code.waitingForVideoPresence)
        #expect(MediaFixture.calls.withLock { $0.requests.isEmpty })
        if missing {
            #expect(requests.withLock { $0.isEmpty })
            try await device.take(.string(#"{"t":"synced"}"#), from: first)
        }
        #expect(requests.withLock { $0 } == [ask])
        _ = await device.send(item, files: [file])
        #expect(requests.withLock { $0 } == [ask])
        await device.closeSocket()
        let next = await device.silentSocket()
        try await device.take(.string(#"{"t":"synced"}"#), from: next)
        #expect(requests.withLock { $0 } == [ask, ask])
        guard case .accepted(let sent, _) = await device.send(item, files: [file]) else {
            Issue.record("Expected retry after presence")
            return
        }
        #expect(sent?.id == item.id)
    }

    @Test(arguments: ["hevc", "retry", "invalid", "both", "noSavings", "cancel", "outputPath"])
    func videoCodecDecisionSurvivesUploadAndResume(_ scenario: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try await fixture(negotiated: true)
        let session = await device.session
        defer {
            session.cancelAll()
            try? fm.removeItem(at: folder)
        }
        let file = try await movie(seconds: 2)
        let original = try Data(contentsOf: file)
        var padded = original
        var size = UInt32(256_000).bigEndian
        padded.append(withUnsafeBytes(of: &size) { Data($0) })
        padded.append(Data("free".utf8))
        padded.append(Data(count: 256_000 - 8))
        try padded.write(to: file)
        let scratch = folder.appendingPathComponent("prepared")
        try fm.createDirectory(at: scratch, withIntermediateDirectories: false)
        let attempts = OSAllocatedUnfairLock<[String]>(initialState: [])
        let transcode: WinkMedia.TranscodeVideo = { conversion, output in
            switch conversion {
            case .hevc900AAC16(let input):
                #expect(input == file)
                attempts.withLock { $0.append("hevc") }
                switch scenario {
                case "hevc": try original.write(to: output)
                case "invalid": try Data("invalid".utf8).write(to: output)
                case "noSavings": try FileManager.default.copyItem(at: file, to: output)
                case "cancel": throw CancellationError()
                case "outputPath":
                    // The native error is invalidPath, but the operation identifies the output.
                    let invalid = try #require(URL(string: "invalid:output"))
                    try await WinkMedia.transcodeVideo(conversion, to: invalid)
                default: throw PreparationError.encoding
                }
            case .h264900AAC16(let input):
                #expect(input == file)
                attempts.withLock { $0.append("h264") }
                if scenario == "both" { throw PreparationError.decoding }
                try await WinkTransfer.transcode(conversion, to: output)
            case .aac16: Issue.record("Unexpected audio-only conversion")
            }
        }
        if scenario == "cancel" {
            await #expect(throws: CancellationError.self) {
                try await device.prepareUpload(of: file, contentType: "video/mp4", in: scratch, transcodeVideo: transcode)
            }
            #expect(attempts.withLock { $0 } == ["hevc"])
            #expect(try fm.contentsOfDirectory(atPath: scratch.path).isEmpty)
            return
        }
        let upload = try await device.prepareUpload(of: file, contentType: "video/mp4", in: scratch, transcodeVideo: transcode)
        defer { upload.media?.cleanup() }
        let expected: Instruction.Attachment.File.VideoTransfer
        switch scenario {
        case "hevc": expected = .init(codec: .hevc)
        case "noSavings": expected = .init(codec: .original, originalReason: .noSavings)
        case "both":
            expected = .init(
                codec: .original,
                originalReason: .encoderFailed,
                hevcFailure: .encoding,
                h264Failure: .decoding
            )
        case "outputPath": expected = .init(codec: .h264, hevcFailure: .output)
        default: expected = .init(codec: .h264, hevcFailure: scenario == "invalid" ? .validation : .encoding)
        }
        let calls = expected.hevcFailure == nil ? ["hevc"] : ["hevc", "h264"]
        #expect(attempts.withLock { $0 } == calls)
        #expect(upload.videoTransfer == expected)
        #expect((upload.source == file) == (expected.codec == .original))
        #expect(try Data(contentsOf: file) == padded)
        if expected.codec == .h264 {
            let video = try await AVURLAsset(url: upload.source).loadTracks(withMediaType: .video)
            let track = try #require(video.first)
            let descriptions = try await track.load(.formatDescriptions)
            #expect(descriptions.first.map(CMFormatDescriptionGetMediaSubType) == kCMVideoCodecType_H264)
        }
        let uploaded = try await device.upload(upload)
        #expect(uploaded.videoTransfer == expected)
        #expect(uploaded.transfer == nil)
        let body = try #require(MediaFixture.calls.withLock { $0.reservations.first })
        let json = try #require(JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(json["videoTransfer"] == nil)
        let resumed = try await device.prepareUpload(of: file, contentType: "video/mp4", in: scratch, transcodeVideo: transcode)
        #expect(resumed.resumed?.file == uploaded)
        #expect(resumed.videoTransfer == expected)
        #expect(attempts.withLock { $0 } == calls)
    }
}
