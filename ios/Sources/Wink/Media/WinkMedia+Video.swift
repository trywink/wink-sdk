import Foundation
import WinkProtocol
import WinkTransfer
import os

/// How a video is made smaller: converted to HEVC, or to H.264 when that fails.
@available(iOS 26, macOS 26, *)
extension WinkMedia {
    /// What converts a video.
    ///
    /// A test has its own.
    typealias TranscodeVideo = @Sendable (RecordingConversion, URL) async throws -> Void

    /// How a conversion ended.
    private enum Conversion {
        case smaller(WinkMedia, durationMs: Int)
        /// It works, but it is not smaller than the original.
        case notSmaller
        case failed(VideoTransfer.Stage)
    }

    /// A conversion that failed where Wink Transfer says.
    private struct ReportedFailure: Error {
        let stage: RecordingFailureStage
    }

    static func transcodeVideo(_ conversion: RecordingConversion, to output: URL) async throws {
        // Wink Transfer notes the cause by itself. Here only the stage is kept.
        let reportedStage = OSAllocatedUnfairLock<RecordingFailureStage?>(initialState: nil)
        do {
            try await WinkTransfer.transcode(conversion, to: output) { diagnostic in
                reportedStage.withLock { $0 = diagnostic.stage }
            }
        } catch {
            guard let stage = reportedStage.withLock({ $0 }) else { throw error }
            throw ReportedFailure(stage: stage)
        }
    }

    /// Returns the smaller version of a video, or why the original goes.
    ///
    /// - Parameters:
    ///   - file: The original.
    ///   - bytes: How many bytes it has.
    ///   - scratch: Where to make the folder of the version.
    ///   - transcode: What converts it.
    /// - Returns: The version, whose media is to be deleted with ``cleanup()``.
    /// - Throws: That the original is no longer as it was, or that it was cancelled.
    static func prepareVideo(
        file: URL,
        bytes: Int,
        scratch: URL,
        transcode: @escaping TranscodeVideo
    ) async throws -> Version {
        let task = Task.detached(priority: .utility) {
            try await smallestVersion(ofVideo: file, size: bytes, in: scratch, transcode: transcode)
        }
        return try await withTaskCancellationHandler {
            try await task.value
        } onCancel: {
            task.cancel()
        }
    }

    private static func smallestVersion(
        ofVideo file: URL,
        size: Int,
        in folder: URL,
        transcode: TranscodeVideo
    ) async throws -> Version {
        try Task.checkCancellation()
        do {
            guard try byteCount(ofFile: file) == size else { throw invalid }
        } catch {
            recordVideoIO(.input, error: error)
            throw error
        }
        let directory: URL
        do {
            directory = try makeDirectory(in: folder)
        } catch {
            recordVideoIO(.output, error: error)
            return original(.storage)
        }
        var isKept = false
        defer { if !isKept { try? FileManager.default.removeItem(at: directory) } }
        let version = try await convert(file, size: size, in: directory, transcode: transcode)
        isKept = version.media != nil
        return version
    }

    /// The original, once its reason is noted.
    private static func original(
        _ reason: OriginalReason,
        hevcFailure: VideoTransfer.Stage? = nil,
        h264Failure: VideoTransfer.Stage? = nil
    ) -> Version {
        recordOriginal(reason)
        return .originalVideo(reason, hevcFailure: hevcFailure, h264Failure: h264Failure)
    }
}

// MARK: - Converting

@available(iOS 26, macOS 26, *)
extension WinkMedia {
    /// Converts a video, each time from the original.
    private static func convert(
        _ file: URL,
        size: Int,
        in directory: URL,
        transcode: TranscodeVideo
    ) async throws -> Version {
        let hevc = try await convert(file, size: size, to: .hevc, in: directory, transcode: transcode)
        guard case .failed(let hevcFailure) = hevc else { return version(from: hevc, codec: .hevc) }
        let h264 = try await convert(file, size: size, to: .h264, in: directory, transcode: transcode)
        return version(from: h264, codec: .h264, hevcFailure: hevcFailure)
    }

    private static func version(
        from conversion: Conversion,
        codec: VideoTransfer.Codec,
        hevcFailure: VideoTransfer.Stage? = nil
    ) -> Version {
        switch conversion {
        case .smaller(let media, let durationMs):
            return Version(media: media, durationMs: durationMs, videoTransfer: VideoTransfer(codec: codec, hevcFailure: hevcFailure))
        case .notSmaller:
            return original(.noSavings, hevcFailure: hevcFailure)
        case .failed(let stage):
            let reason: OriginalReason =
                switch stage {
                case .validation: .invalidOutput
                case .output: .storage
                default: .encoderFailed
                }
            return original(reason, hevcFailure: hevcFailure, h264Failure: stage)
        }
    }

    private static func convert(
        _ file: URL,
        size: Int,
        to codec: VideoTransfer.Codec,
        in directory: URL,
        transcode: TranscodeVideo
    ) async throws -> Conversion {
        try Task.checkCancellation()
        let output = directory.appendingPathComponent(codec.rawValue + ".mp4")
        do {
            try await transcode(codec == .hevc ? .hevc900AAC16(file) : .h264900AAC16(file), output)
            try Task.checkCancellation()
        } catch {
            let stage = (error as? ReportedFailure)?.stage ?? RecordingFailureStage.classify(error)
            return try failure(error, of: codec, at: VideoTransfer.Stage(stage), output: output)
        }
        do {
            let (outputSize, durationMs) = try await check(output, codec: codec)
            try Task.checkCancellation()
            guard outputSize < size else { return .notSmaller }
            let media = WinkMedia(url: output, marker: nil, originalSize: size, directory: directory)
            return .smaller(media, durationMs: durationMs)
        } catch {
            return try failure(error, of: codec, at: .validation, output: output)
        }
    }

    /// Measures a video that was just converted.
    ///
    /// - Throws: ``invalid`` when it is not one, or ``tooLong``.
    private static func check(_ output: URL, codec: VideoTransfer.Codec) async throws -> (byteCount: Int, durationMs: Int) {
        let byteCount: Int
        do {
            byteCount = try output.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        } catch {
            recordVideoIO(.validation, error: error, codec: codec)
            throw invalid
        }
        guard byteCount > 0, let durationMs = try await durationMs(of: output, kind: .video, codec: codec) else { throw invalid }
        return (byteCount, durationMs)
    }

    /// Notes a conversion that failed, and deletes what is left of it.
    ///
    /// - Throws: `CancellationError` when it did not fail, but was cancelled.
    private static func failure(
        _ error: Error,
        of codec: VideoTransfer.Codec,
        at stage: VideoTransfer.Stage,
        output: URL
    ) throws -> Conversion {
        try Task.checkCancellation()
        guard stage != .cancelled, !(error is CancellationError) else { throw CancellationError() }
        log.notice("Video \(codec.rawValue, privacy: .public) failed at \(stage.rawValue, privacy: .public)")
        try? FileManager.default.removeItem(at: output)
        return .failed(stage)
    }
}

extension Instruction.Attachment.File.VideoTransfer.Stage {
    @available(iOS 26, macOS 26, *)
    fileprivate init(_ stage: RecordingFailureStage) {
        self =
            switch stage {
            case .input: .input
            case .tracks: .tracks
            case .dimensions: .dimensions
            case .decoding: .decoding
            case .encoding: .encoding
            case .pipeline: .pipeline
            case .validation: .validation
            case .output: .output
            case .unavailable: .unavailable
            case .cancelled: .cancelled
            case .unknown: .unknown
            }
    }
}
