#if os(iOS)
import AVFoundation

/// A voice note under way: what records it, and the audio session of the app, which is left as it was.
///
/// Sampling and stopping share one serial queue. A busy main thread can delay drawing the levels without delaying their measurement.
final class NoteRecording: @unchecked Sendable {
    /// The audio session of the app before the note.
    struct SessionSettings: Sendable {
        private let category: AVAudioSession.Category
        private let mode: AVAudioSession.Mode
        private let options: AVAudioSession.CategoryOptions

        init(of session: AVAudioSession) {
            category = session.category
            mode = session.mode
            options = session.categoryOptions
        }

        func restore() {
            let session = AVAudioSession.sharedInstance()
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            try? session.setCategory(category, mode: mode, options: options)
        }
    }

    private static let audioSettings: [String: any Sendable] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: 44_100,
        AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
    ]

    let countdown = RecordingCountdown(.voice)
    private let sampling = DispatchQueue(label: "dev.trywink.voice.levels", qos: .userInitiated)
    private var meter: DispatchSourceTimer?
    private let recorder: AVAudioRecorder
    private let previousSettings: SessionSettings

    init(recorder: AVAudioRecorder, previousSettings: SessionSettings) {
        self.recorder = recorder
        self.previousSettings = previousSettings
    }

    /// Starts to record, or returns nil when it cannot.
    static func start() -> NoteRecording? {
        let session = AVAudioSession.sharedInstance()
        let previousSettings = SessionSettings(of: session)
        do {
            // Mixed with the others, so that the sound of the app is not cut.
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .mixWithOthers])
            try session.setActive(true)
            return NoteRecording(recorder: try startRecorder(), previousSettings: previousSettings)
        } catch {
            previousSettings.restore()
            return nil
        }
    }

    private static func startRecorder() throws -> AVAudioRecorder {
        let file = try VoiceNote.makeFile()
        do {
            let recorder = try AVAudioRecorder(url: file, settings: audioSettings)
            recorder.isMeteringEnabled = true
            // It stops by itself at the limit.
            let hasStarted = recorder.record(forDuration: TimeInterval(RecordingCountdown.Limit.voice.seconds))
            guard hasStarted else { throw RecordingFile.Failure.cannotSave }
            return recorder
        } catch {
            VoiceNote.discard(file)
            throw error
        }
    }

    /// Reads the power off the main thread and delivers each reading in order.
    func measure(every interval: TimeInterval, receive: @escaping @MainActor @Sendable (Float) -> Void) {
        let timer = DispatchSource.makeTimerSource(queue: sampling)
        timer.schedule(deadline: .now() + interval, repeating: interval, leeway: .milliseconds(2))
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            recorder.updateMeters()
            let power = recorder.averagePower(forChannel: 0)
            DispatchQueue.main.async { receive(power) }
        }
        meter = timer
        timer.activate()
    }

    /// Stops, and returns the note, or nil when nothing was recorded.
    func stop() -> URL? {
        meter?.cancel()
        sampling.sync { recorder.stop() }
        previousSettings.restore()
        let file = recorder.url
        let attributes = try? FileManager.default.attributesOfItem(atPath: file.path)
        let byteCount = attributes?[.size] as? Int ?? 0
        guard byteCount > 0 else {
            VoiceNote.discard(file)
            return nil
        }
        return file
    }
}
#endif
