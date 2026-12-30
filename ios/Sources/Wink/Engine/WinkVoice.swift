#if os(macOS) && WINK_ENGINE_CLIENT
import AVFoundation
import Foundation
import Synchronization

private let voiceQueue = DispatchQueue(label: "dev.trywink.voice", qos: .userInitiated)
private let voice = Mutex<EngineVoice?>(nil)
private let microphone = DispatchSemaphore(value: 1)
private let voiceSlots = DispatchSemaphore(value: 2)
#if WINK_ENGINE_LAB
private let fixture = Mutex<Data?>(nil)

/// Sets a synthetic audio source in the isolated test build.
@_cdecl("wink_voice_lab_source")
public func voiceLabSource(_ bytes: UnsafePointer<UInt8>?, _ count: Int32) -> Int32 {
    guard let bytes, (12...1_000_000).contains(count) else { return 0 }
    let data = Data(bytes: bytes, count: Int(count))
    guard data[4..<8] == Data("ftyp".utf8) else { return 0 }
    fixture.withLock { $0 = data }
    return 1
}
#endif

/// Checks host readiness without requesting recording permission.
@_cdecl("wink_voice_available")
public func voiceAvailable() -> Int32 {
    #if WINK_ENGINE_LAB
    return fixture.withLock { $0 == nil ? 0 : 1 }
    #else
    guard let reason = Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") as? String,
        !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
        AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
    else { return 0 }
    return 1
    #endif
}

final class EngineVoice: @unchecked Sendable {
    private init() {}

    static func begin() -> EngineVoice? {
        guard voiceAvailable() == 1, voiceSlots.wait(timeout: .now()) == .success else { return nil }
        guard microphone.wait(timeout: .now()) == .success else {
            voiceSlots.signal()
            return nil
        }
        let note = EngineVoice()
        voiceQueue.async { note.start() }
        return note
    }

    private var ownsSource = true

    func movieAudio(_ completion: @escaping @Sendable (Data?) -> Void) {
        voiceQueue.async {
            guard
                self.state.withLock({ state in
                    guard case .recording = state.phase else { return false }
                    state.phase = .saving
                    return true
                })
            else { return completion(nil) }
            self.save()
            let audio: Data? = self.state.withLock { state in
                guard case .ready(let bytes) = state.phase else { return nil }
                state.phase = .cancelled
                return bytes
            }
            completion(audio)
        }
    }

    enum Phase {
        case starting, recording, saving
        case ready(Data)
        case failed, cancelled
    }
    struct State {
        var phase = Phase.starting
        var level: Int32 = 0
        // Levels only. A slower renderer may read multiple samples after a delayed frame.
        var unread: [Int32] = []

        mutating func record(_ sample: Int32) {
            level = sample
            guard sample > 0 else { return }
            if unread.count == 64 { unread.removeFirst() }
            unread.append(sample)
        }
    }
    let state = Mutex(State())
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("wink-voice-" + UUID().uuidString)
    private var url: URL { folder.appendingPathComponent("voice.m4a") }
    // Only the serial queue touches the recorder, metering timer and temporary file.
    private var timer: DispatchSourceTimer?
    #if WINK_ENGINE_LAB
    private var levels = [Int32]()
    private var produced = 0
    private var started = ContinuousClock.now
    #else
    private var recorder: AVAudioRecorder?
    #endif

    deinit { voiceSlots.signal() }

    private func clean() {
        timer?.cancel()
        timer = nil
        #if !WINK_ENGINE_LAB
        recorder?.stop()
        recorder = nil
        #endif
        if ownsSource {
            ownsSource = false
            microphone.signal()
        }
        try? FileManager.default.removeItem(at: folder)
    }

    private func fail() {
        state.withLock { $0.phase = .failed }
        clean()
    }

    private func active() -> Bool {
        state.withLock {
            if case .recording = $0.phase { return true }
            return false
        }
    }

    private static func meter(_ power: Float) -> Int32 {
        guard power.isFinite else { return 50 }
        return Int32(min(1, max(0.05, (power + 50) / 45)) * 1000)
    }

    func start() {
        guard
            state.withLock({
                if case .starting = $0.phase { return true }
                return false
            })
        else { return }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            #if WINK_ENGINE_LAB
            guard let data = fixture.withLock({ $0 }) else { return fail() }
            try data.write(to: url)
            let file = try AVAudioFile(forReading: url)
            let format = file.processingFormat
            guard (8_000...96_000).contains(format.sampleRate), (1...2).contains(format.channelCount),
                file.length > 0, Double(file.length) <= format.sampleRate * 60
            else { return fail() }
            let frames = AVAudioFrameCount(format.sampleRate * 0.08)
            guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return fail() }
            while file.framePosition < file.length && levels.count < 750 {
                try file.read(into: buffer, frameCount: frames)
                guard buffer.frameLength > 0, let samples = buffer.floatChannelData?[0] else { break }
                var energy: Float = 0
                for index in 0..<Int(buffer.frameLength) { energy += samples[index] * samples[index] }
                levels.append(Self.meter(10 * log10(max(1e-10, energy / Float(buffer.frameLength)))))
            }
            guard !levels.isEmpty else { return fail() }
            started = .now
            #else
            guard voiceAvailable() == 1 else { return fail() }
            let audio = try AVAudioRecorder(
                url: url,
                settings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1,
                    AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue, AVEncoderBitRateKey: 64_000,
                ]
            )
            recorder = audio
            audio.isMeteringEnabled = true
            guard audio.record(forDuration: 60) else { return fail() }
            #endif
            state.withLock { if case .starting = $0.phase { $0.phase = .recording } }
            guard active() else { return clean() }
            let ticker = DispatchSource.makeTimerSource(flags: .strict, queue: voiceQueue)
            timer = ticker
            ticker.setEventHandler { [weak self] in self?.tick() }
            ticker.schedule(deadline: .now() + .milliseconds(80), repeating: .milliseconds(80), leeway: .milliseconds(2))
            ticker.resume()
        } catch { fail() }
    }

    private func tick() {
        guard active() else { return }
        #if WINK_ENGINE_LAB
        let elapsed = started.duration(to: .now).components
        let index = Int(elapsed.seconds) * 1000 + Int(elapsed.attoseconds / 1_000_000_000_000_000)
        let complete = min(levels.count, index / 80)
        state.withLock { state in
            while produced < complete {
                state.record(levels[produced])
                produced += 1
            }
            if produced == levels.count { state.record(-2) }
        }
        #else
        let value: Int32
        if let recorder, recorder.isRecording {
            recorder.updateMeters()
            value = Self.meter(recorder.averagePower(forChannel: 0))
        } else {
            value = -2
        }
        state.withLock { $0.record(value) }
        #endif
    }

    func finish() -> Int32 {
        state.withLock { state in
            guard case .recording = state.phase else { return 0 }
            state.phase = .saving
            voiceQueue.async { self.save() }
            return 1
        }
    }

    private func save() {
        defer { clean() }
        #if !WINK_ENGINE_LAB
        recorder?.stop()
        recorder = nil
        #endif
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
            (12...1_000_000).contains(size), let bytes = try? Data(contentsOf: url), bytes.count == size
        else { return fail() }
        state.withLock { if case .saving = $0.phase { $0.phase = .ready(bytes) } }
    }

    func cancel() {
        state.withLock { $0.phase = .cancelled }
        voiceQueue.async { self.clean() }
    }
}

/// Starts a voice note using the available source.
@_cdecl("wink_voice_begin")
public func voiceBegin() -> Int32 {
    guard voiceAvailable() == 1 else { return 0 }
    return voice.withLock { slot in
        guard slot == nil, let note = EngineVoice.begin() else { return 0 }
        slot = note
        return 1
    }
}

/// Reports the current recording level or a terminal state.
@_cdecl("wink_voice_level")
public func voiceLevel() -> Int32 {
    voice.withLock { slot in
        guard let note = slot else { return -1 }
        return note.state.withLock { state in
            switch state.phase {
            case .starting: return 0
            case .recording: return state.level
            default: return -1
            }
        }
    }
}

/// Reads each available meter sample once, independently of the rendering frame rate.
@_cdecl("wink_voice_next_level")
public func voiceNextLevel() -> Int32 {
    voice.withLock { slot in
        guard let note = slot else { return -1 }
        return note.state.withLock { state in
            switch state.phase {
            case .starting: return 0
            case .recording:
                if !state.unread.isEmpty { return state.unread.removeFirst() }
                return state.level < 0 ? state.level : 0
            default: return -1
            }
        }
    }
}

/// Finishes the active voice note asynchronously.
@_cdecl("wink_voice_finish")
public func voiceFinish() -> Int32 { voice.withLock { $0?.finish() ?? 0 } }

/// Copies the encoded voice note when ready.
@_cdecl("wink_voice_poll")
public func voicePoll(_ bytes: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> Int32 {
    voice.withLock { slot in
        guard let note = slot else { return -1 }
        let result: Int32 = note.state.withLock { state in
            switch state.phase {
            case .starting, .recording, .saving: return 0
            case .cancelled, .failed: return -1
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

/// Discards the current voice note.
@_cdecl("wink_voice_cancel")
public func voiceCancel() {
    voice.withLock { slot in
        slot?.cancel()
        slot = nil
    }
}
#endif
