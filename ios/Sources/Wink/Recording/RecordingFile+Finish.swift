@preconcurrency import AVFoundation
import Foundation

/// A recording that ended: checked, and cut if it is too long, before it is offered to send.
extension RecordingFile {
    /// Checks a recording, and leaves it ready to send.
    ///
    /// The system can end one late, and its sound can have half a packet more. One within its limit stays as it is.
    ///
    /// - Parameters:
    ///   - file: The recording, which is replaced if it has to change.
    ///   - limit: What it is, and how long it can be.
    ///   - silent: Whether it was asked for without sound.
    /// - Returns: How long it lasts, in seconds.
    /// - Throws: A ``Failure``, or what the system said, when it cannot be used.
    static func finish(_ file: URL, as limit: RecordingCountdown.Limit, silent: Bool = false) async throws -> TimeInterval {
        let asset = AVURLAsset(url: file, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let duration = try await asset.load(.duration)
        let videoTracks = try await asset.loadTracks(withMediaType: .video)
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)
        let hasItsTracks = limit.kind == .video ? !videoTracks.isEmpty : videoTracks.isEmpty && !audioTracks.isEmpty
        guard isDuration(duration), hasItsTracks else { throw Failure.invalidRecording }

        // The system can record the sound of the app even with the microphone off, and it must not go.
        if silent, limit.kind == .video, !audioTracks.isEmpty {
            let picture = try await composition(of: videoTracks)
            return try await replace(file, with: picture, limit: limit, videoTrackCount: videoTracks.count, audioTrackCount: 0)
        }
        var end = duration
        for track in videoTracks + audioTracks {
            end = max(end, try await track.load(.timeRange).end)
        }
        guard end > limit.duration else { return duration.seconds }
        do {
            return try await replace(
                file,
                with: asset,
                limit: limit,
                videoTrackCount: videoTracks.count,
                audioTrackCount: audioTracks.count
            )
        } catch {
            throw Failure.cannotSave
        }
    }

    private static func isDuration(_ time: CMTime) -> Bool {
        time.isNumeric && time.epoch == 0 && time > .zero
    }

    private static func composition(of videoTracks: [AVAssetTrack]) async throws -> AVComposition {
        let composition = AVMutableComposition()
        for source in videoTracks {
            let track = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
            guard let track else { throw Failure.cannotSave }
            let range = try await source.load(.timeRange)
            try track.insertTimeRange(range, of: source, at: range.start)
            track.preferredTransform = try await source.load(.preferredTransform)
        }
        return composition
    }
}

// MARK: - Cutting it

extension RecordingFile {
    /// Writes a recording again within its limit, without encoding it, and puts it in the place of the one there was.
    private static func replace(
        _ file: URL,
        with asset: AVAsset,
        limit: RecordingCountdown.Limit,
        videoTrackCount: Int,
        audioTrackCount: Int
    ) async throws -> TimeInterval {
        let cut = cut(of: file)
        defer { try? FileManager.default.removeItem(at: cut) }
        try await export(asset, to: cut, limit: limit)
        try Task.checkCancellation()
        let result = AVURLAsset(url: cut, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let duration = try await result.load(.duration)
        guard isDuration(duration), duration <= limit.duration,
            try await result.loadTracks(withMediaType: .video).count == videoTrackCount,
            try await result.loadTracks(withMediaType: .audio).count == audioTrackCount
        else { throw Failure.cannotSave }
        _ = try FileManager.default.replaceItemAt(file, withItemAt: cut)
        return duration.seconds
    }

    private static func export(_ asset: AVAsset, to cut: URL, limit: RecordingCountdown.Limit) async throws {
        guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else { throw Failure.cannotSave }
        // Without encoding it, the sound can keep two whole packets more, which are less than this.
        let margin = CMTime(value: limit.kind == .voice ? 50 : 0, timescale: 1000)
        let duration = min(limit.duration - margin, try await asset.load(.duration))
        session.timeRange = CMTimeRange(start: .zero, duration: duration)
        let fileType: AVFileType = limit.kind == .video ? .mp4 : .m4a
        if #available(iOS 18, macOS 15, *) {
            try await session.export(to: cut, as: fileType)
        } else {
            session.outputURL = cut
            session.outputFileType = fileType
            await session.export()
            guard session.status == .completed else { throw Failure.cannotSave }
        }
    }
}

extension RecordingCountdown.Limit {
    fileprivate var duration: CMTime { CMTime(value: Int64(seconds), timescale: 1) }
}
