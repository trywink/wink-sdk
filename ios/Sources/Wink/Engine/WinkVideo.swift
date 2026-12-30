#if os(macOS) && WINK_ENGINE_CLIENT
import AVFoundation
import CoreGraphics
import Foundation
import Synchronization

// Only game frames. Narration uses the same permission gate as voice notes.
private let movies = Mutex<GameMovie?>(nil)
// A cancelling encoder may be finishing asynchronously. Bound retired work too.
private let movieSlots = DispatchSemaphore(value: 2)
private let encoder = DispatchQueue(label: "dev.trywink.game-video", qos: .userInitiated)

private final class GameMovie: @unchecked Sendable {
    enum Phase {
        case writing, finishing
        case ready(Data)
        case failed, cancelled
    }
    struct Gate {
        var phase = Phase.writing
        var pending = 0
        var last = -1
    }
    let gate = Mutex(Gate())
    let width: Int
    let height: Int
    let outputWidth: Int
    let outputHeight: Int
    let fps: Int
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("wink-game-" + UUID().uuidString)
    var url: URL { folder.appendingPathComponent("clip.mp4") }

    // Only the serial encoder queue touches AVFoundation or the temporary file.
    private var writer: AVAssetWriter?
    private var input: AVAssetWriterInput?
    private var adaptor: AVAssetWriterInputPixelBufferAdaptor?
    private var finalizing = false
    private var written = 0
    private var narration: EngineVoice?
    private var audio: Data?
    private var movieComplete = false
    private var export: Task<Void, Never>?

    init(width: Int, height: Int, fps: Int) {
        self.width = width
        self.height = height
        self.fps = fps
        let ratio = min(1, 1280 / Double(max(width, height)), 720 / Double(min(width, height)))
        outputWidth = Int(Double(width) * ratio / 2) * 2
        outputHeight = Int(Double(height) * ratio / 2) * 2
    }

    deinit { movieSlots.signal() }

    private func clean() {
        narration?.cancel()
        export?.cancel()
        if finalizing { return }
        if writer?.status == .writing { writer?.cancelWriting() }
        writer = nil
        input = nil
        adaptor = nil
        try? FileManager.default.removeItem(at: folder)
    }

    private func fail() {
        gate.withLock { state in state.phase = .failed }
        clean()
    }

    func cancel() {
        gate.withLock { state in state.phase = .cancelled }
        encoder.async { self.clean() }
    }

    func enableVoice() -> Bool {
        narration = EngineVoice.begin()
        return narration != nil
    }

    func prepare() {
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
            self.writer = writer
            let settings: [String: Any] = [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: outputWidth, AVVideoHeightKey: outputHeight,
                AVVideoCompressionPropertiesKey: [
                    AVVideoAverageBitRateKey: 1_000_000,
                    AVVideoExpectedSourceFrameRateKey: fps,
                    AVVideoMaxKeyFrameIntervalKey: fps * 2,
                    AVVideoAllowFrameReorderingKey: false,
                ],
            ]
            let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
            input.expectsMediaDataInRealTime = true
            let adaptor = AVAssetWriterInputPixelBufferAdaptor(
                assetWriterInput: input,
                sourcePixelBufferAttributes: [
                    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                    kCVPixelBufferWidthKey as String: outputWidth,
                    kCVPixelBufferHeightKey as String: outputHeight,
                    kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
                ]
            )
            guard writer.canAdd(input) else { return fail() }
            writer.add(input)
            guard writer.startWriting() else { return fail() }
            writer.startSession(atSourceTime: .zero)
            self.input = input
            self.adaptor = adaptor
        } catch { fail() }
    }

    func accept(_ pixels: UnsafePointer<UInt8>, count: Int, time: Int) -> Int32 {
        guard count == width * height * 4, (0..<45_000).contains(time) else { return -1 }
        return gate.withLock { state in
            guard case .writing = state.phase else { return -1 }
            guard state.pending < 2, time > state.last,
                state.last < 0 || time - state.last >= 1000 / fps
            else { return 0 }
            state.last = time
            state.pending += 1
            let bytes = Data(bytes: pixels, count: count)
            encoder.async { [self] in
                defer { gate.withLock { $0.pending -= 1 } }
                autoreleasepool { append(bytes, at: time) }
            }
            return 1
        }
    }

    private func append(_ bytes: Data, at time: Int) {
        guard let input, let adaptor, writer?.status == .writing else { return }
        guard input.isReadyForMoreMediaData else { return }
        var pixel: CVPixelBuffer?
        guard let pool = adaptor.pixelBufferPool,
            CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pixel) == kCVReturnSuccess, let pixel,
            render(bytes, into: pixel)
        else { return fail() }
        let stamp = CMTime(value: written == 0 ? 0 : Int64(time), timescale: 1000)
        guard adaptor.append(pixel, withPresentationTime: stamp) else { return fail() }
        written += 1
    }

    private func render(_ bytes: Data, into pixel: CVPixelBuffer) -> Bool {
        guard CVPixelBufferLockBaseAddress(pixel, []) == kCVReturnSuccess else { return false }
        defer { CVPixelBufferUnlockBaseAddress(pixel, []) }
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let provider = CGDataProvider(data: bytes as CFData),
            let image = CGImage(
                width: width,
                height: height,
                bitsPerComponent: 8,
                bitsPerPixel: 32,
                bytesPerRow: width * 4,
                space: space,
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                provider: provider,
                decode: nil,
                shouldInterpolate: true,
                intent: .defaultIntent
            ),
            let address = CVPixelBufferGetBaseAddress(pixel),
            let context = CGContext(
                data: address,
                width: outputWidth,
                height: outputHeight,
                bitsPerComponent: 8,
                bytesPerRow: CVPixelBufferGetBytesPerRow(pixel),
                space: space,
                bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
            )
        else { return false }
        context.translateBy(x: 0, y: CGFloat(outputHeight))
        context.scaleBy(x: 1, y: -1)
        context.interpolationQuality = .medium
        context.draw(image, in: CGRect(x: 0, y: 0, width: outputWidth, height: outputHeight))
        return true
    }

    func finish(at time: Int) -> Int32 {
        gate.withLock { state in
            guard case .writing = state.phase, state.last >= 0, time > state.last, time <= 45_000 else { return 0 }
            state.phase = .finishing
            encoder.async { self.end(at: time) }
            return 1
        }
    }

    private func end(at time: Int) {
        guard let writer, let input, written > 0 else { return fail() }
        narration?.movieAudio { [self] data in
            encoder.async { [self] in
                guard finishing else { return }
                guard let data else { return fail() }
                audio = data
                publishIfReady()
            }
        }
        writer.endSession(atSourceTime: CMTime(value: Int64(time), timescale: 1000))
        input.markAsFinished()
        finalizing = true
        writer.finishWriting {
            encoder.async { [self] in
                finalizing = false
                guard finishing else { return clean() }
                guard self.writer?.status == .completed else { return fail() }
                movieComplete = true
                publishIfReady()
            }
        }
    }

    private var finishing: Bool {
        gate.withLock { state in
            if case .finishing = state.phase { return true }
            return false
        }
    }

    private func publishIfReady() {
        guard movieComplete else { return }
        guard narration != nil else { return publish(url) }
        guard let audio else { return }
        finalizing = true
        export = Task {
            let result = try? await mux(audio)
            encoder.async { [self] in
                finalizing = false
                export = nil
                guard finishing else { return clean() }
                guard let result else { return fail() }
                publish(result)
            }
        }
    }

    private func publish(_ file: URL) {
        defer { clean() }
        guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize,
            (1...8_000_000).contains(size), let data = try? Data(contentsOf: file), data.count == size
        else { return fail() }
        gate.withLock { state in
            if case .finishing = state.phase { state.phase = .ready(data) }
        }
    }

    private func mux(_ audio: Data) async throws -> URL {
        try Task.checkCancellation()
        let voiceURL = folder.appendingPathComponent("audio.m4a")
        let destination = folder.appendingPathComponent("narrated.mp4")
        try audio.write(to: voiceURL)
        let composition = AVMutableComposition()
        var duration = CMTime.invalid
        for (type, file) in [(AVMediaType.video, url), (.audio, voiceURL)] {
            let asset = AVURLAsset(url: file)
            guard let source = try await asset.loadTracks(withMediaType: type).first,
                let track = composition.addMutableTrack(withMediaType: type, preferredTrackID: kCMPersistentTrackID_Invalid)
            else { throw CocoaError(.fileReadCorruptFile) }
            var range = try await source.load(.timeRange)
            guard range.duration.isNumeric, range.duration > .zero else { throw CocoaError(.fileReadCorruptFile) }
            if type == .video { duration = range.duration } else { range.duration = min(range.duration, duration) }
            try track.insertTimeRange(range, of: source, at: .zero)
        }
        guard let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough)
        else { throw CocoaError(.fileWriteUnknown) }
        try Task.checkCancellation()
        try await session.export(to: destination, as: .mp4)
        return destination
    }
}

/// Reports whether the game can record video with this implementation.
@_cdecl("wink_video_available")
public func gameVideoAvailable() -> Int32 { 1 }

/// Starts a silent recording from frames supplied by the game.
@_cdecl("wink_video_begin")
public func gameVideoBegin(_ width: Int32, _ height: Int32, _ fps: Int32) -> Int32 {
    beginMovie(width, height, fps, voice: false)
}

/// Starts a narrated movie only when the host has explicitly selected microphone input.
@_cdecl("wink_video_begin_with_voice")
public func gameVideoBeginWithVoice(_ width: Int32, _ height: Int32, _ fps: Int32) -> Int32 {
    beginMovie(width, height, fps, voice: true)
}

private func beginMovie(_ width: Int32, _ height: Int32, _ fps: Int32, voice: Bool) -> Int32 {
    guard (32...4096).contains(width), (32...4096).contains(height), (1...30).contains(fps),
        width * height <= 4096 * 2160
    else { return 0 }
    return movies.withLock { slot in
        guard slot == nil, movieSlots.wait(timeout: .now()) == .success else { return 0 }
        let movie = GameMovie(width: Int(width), height: Int(height), fps: Int(fps))
        guard min(movie.outputWidth, movie.outputHeight) >= 16 else { return 0 }
        guard !voice || movie.enableVoice() else { return 0 }
        slot = movie
        encoder.async { movie.prepare() }
        return 1
    }
}

// 1 copied, 0 drop this frame, -1 stop. Input is bottom-up sRGB RGBA8.
/// Accepts bottom-up RGBA bytes and elapsed milliseconds, returning zero on backpressure.
@_cdecl("wink_video_frame")
public func gameVideoFrame(_ pixels: UnsafePointer<UInt8>?, _ count: Int32, _ elapsed: Int32) -> Int32 {
    guard let pixels else { return -1 }
    return movies.withLock { $0?.accept(pixels, count: Int(count), time: Int(elapsed)) ?? -1 }
}

/// Ends the recording at the supplied elapsed time and starts finalizing the movie.
@_cdecl("wink_video_finish")
public func gameVideoFinish(_ elapsed: Int32) -> Int32 {
    movies.withLock { $0?.finish(at: Int(elapsed)) ?? 0 }
}

// 0 while finishing, -1 on failure. A successful poll consumes the movie.
/// Copies the completed MP4, returning zero while waiting or a negative result on failure.
@_cdecl("wink_video_poll")
public func gameVideoPoll(_ bytes: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> Int32 {
    movies.withLock { slot in
        guard let movie = slot else { return -1 }
        let result: Int32 = movie.gate.withLock { state in
            switch state.phase {
            case .writing, .finishing: return 0
            case .failed, .cancelled: return -1
            case .ready(let data):
                guard let bytes, capacity >= data.count else { return -1 }
                data.copyBytes(to: bytes, count: data.count)
                return Int32(data.count)
            }
        }
        if result != 0 { slot = nil }
        return result
    }
}

/// Discards the in-progress recording.
@_cdecl("wink_video_cancel")
public func gameVideoCancel() {
    movies.withLock { slot in
        slot?.cancel()
        slot = nil
    }
}
#endif
