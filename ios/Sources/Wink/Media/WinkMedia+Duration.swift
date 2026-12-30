@preconcurrency import AVFoundation
import Foundation

/// How long a recording or a voice note lasts, measured as Wink Cloud and the computer do.
@available(iOS 26, macOS 26, *)
extension WinkMedia {
    /// Measures a file, or returns nil when it is an image.
    ///
    /// - Parameters:
    ///   - file: The file.
    ///   - kind: Its type, whose tracks it must have.
    ///   - codec: What it was converted to, for the log.
    /// - Returns: How long it lasts, in milliseconds.
    /// - Throws: ``tooLong``, or ``invalid`` when it cannot be read or is not of its type.
    static func durationMs(of file: URL, kind: Kind, codec: VideoTransfer.Codec = .original) async throws -> Int? {
        guard kind != .screenshot else { return nil }
        try Task.checkCancellation()
        do {
            return try await measure(file, kind: kind)
        } catch {
            try Task.checkCancellation()
            if kind == .video { recordVideoIO(codec == .original ? .input : .validation, error: error, codec: codec) }
            throw error as? RelayFailure ?? invalid
        }
    }

    private static func measure(_ file: URL, kind: Kind) async throws -> Int {
        let asset = AVURLAsset(url: file, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let tracks = try await asset.load(.tracks).filter { [.audio, .video].contains($0.mediaType) }
        let hasVideo = tracks.contains { $0.mediaType == .video }
        guard !tracks.isEmpty, hasVideo == (kind == .video) else { throw invalid }
        let container = try await asset.load(.duration)
        var ranges: [CMTimeRange] = []
        for track in tracks {
            try Task.checkCancellation()
            ranges.append(try await track.load(.timeRange))
        }
        try Task.checkCancellation()
        return try durationMs(container: container, tracks: ranges, kind: kind)
    }

    /// Returns how long a file lasts by the longest of what it says and what its tracks do.
    ///
    /// A file can say less than its audio lasts, by a whole packet of it. A track may also begin late.
    static func durationMs(container: CMTime, tracks: [CMTimeRange], kind: Kind = .video) throws -> Int {
        var longest = try milliseconds(container, kind: kind)
        for range in tracks {
            guard range.isValid, range.start.isNumeric else { throw invalid }
            longest = max(longest, try milliseconds(range.duration, kind: kind), try milliseconds(range.end, kind: kind))
        }
        return longest
    }

    /// Rounds a time up to milliseconds, once it is checked against the limit.
    ///
    /// It is compared before it is rounded: one sample too many is too long.
    static func milliseconds(_ time: CMTime, kind: Kind = .video) throws -> Int {
        guard time.isNumeric, time.epoch == 0, time.timescale > 0, time.value > 0 else { throw invalid }
        guard time <= CMTime(value: Int64(kind.maxDurationMs), timescale: 1000) else { throw tooLong }
        return Int(time.convertScale(1000, method: .roundTowardPositiveInfinity).value)
    }
}
