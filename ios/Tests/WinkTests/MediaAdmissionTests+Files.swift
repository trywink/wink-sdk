@preconcurrency import AVFoundation
import Foundation
import Testing
import WinkProtocol

@testable import Wink

// The recordings and the pictures that the tests send.
extension MediaAdmissionTests {
    func audio(seconds: Int, extraFrames: AVAudioFrameCount = 0) throws -> URL {
        let url = folder.appendingPathComponent("voice.m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16_000,
            AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 16_000,
        ]
        let file = try AVAudioFile(forWriting: url, settings: settings)
        let silence = try #require(AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 16_000))
        silence.frameLength = 16_000
        silence.floatChannelData?[0].initialize(repeating: 0, count: 16_000)
        for _ in 0..<seconds { try file.write(from: silence) }
        if extraFrames > 0 {
            silence.frameLength = extraFrames
            try file.write(from: silence)
        }
        return url
    }

    func movie(seconds: Int = 1) async throws -> URL {
        let url = folder.appendingPathComponent("clip.mp4")
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(
            mediaType: .video,
            outputSettings: [
                AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 128, AVVideoHeightKey: 128,
            ]
        )
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        writer.add(input)
        try #require(writer.startWriting())
        writer.startSession(atSourceTime: .zero)
        var pixel: CVPixelBuffer?
        try #require(CVPixelBufferCreate(nil, 128, 128, kCVPixelFormatType_32BGRA, nil, &pixel) == kCVReturnSuccess)
        let frame = try #require(pixel)
        CVPixelBufferLockBaseAddress(frame, [])
        memset(CVPixelBufferGetBaseAddress(frame), 0, CVPixelBufferGetDataSize(frame))
        CVPixelBufferUnlockBaseAddress(frame, [])
        for i in 0..<5 {
            // On a busy machine the encoder takes its time, and to append before it is ready ends the whole run.
            for _ in 0..<6000 where !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            try #require(input.isReadyForMoreMediaData && writer.status == .writing)
            try #require(adaptor.append(frame, withPresentationTime: CMTime(value: Int64(i * seconds), timescale: 5)))
        }
        writer.endSession(atSourceTime: CMTime(value: Int64(seconds), timescale: 1))
        input.markAsFinished()
        await writer.finishWriting()
        try #require(writer.status == .completed)
        return url
    }

    func attachment(_ url: URL) throws -> Instruction.Attachment {
        let name = url.lastPathComponent
        return try .init(
            name: name,
            contentType: Instruction.Attachment.contentType(forName: name),
            size: url.resourceValues(forKeys: [.fileSizeKey]).fileSize
        )
    }
}
