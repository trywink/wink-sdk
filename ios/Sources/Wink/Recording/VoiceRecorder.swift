#if os(iOS)
import AVFoundation
import SwiftUI

/// The voice note of a composer: recorded, saved, and beside the words until «Send» sends them.
///
/// Stopping it, or reaching its limit, sends nothing.
@MainActor
final class VoiceRecorder: ObservableObject {
    /// The seconds left.
    @Published private(set) var remaining = RecordingCountdown.Limit.voice.seconds
    /// How loud the last moments were, from 0 to 1.
    @Published private(set) var levels: [CGFloat] = []
    /// It is starting or saving a note, and takes nothing else meanwhile.
    @Published private(set) var isBusy = false
    /// The note that is ready to send.
    @Published private(set) var readyNote: URL? {
        didSet { onReadyNoteChange?() }
    }
    @Published private(set) var hasFailedToSend = false
    /// Which note is being saved.
    ///
    /// Without it, what is saved is no longer wanted.
    @Published private var savingID: UUID?
    @Published private var recording: NoteRecording?
    private var meter: Timer?

    var onReadyNoteChange: (@MainActor () -> Void)?
    var onSaveFailure: (@MainActor (RecordingFile.Failure) -> Void)?

    var isRecording: Bool { recording != nil }
    var isSaving: Bool { savingID != nil }
    /// The note has the place of the text until it is saved.
    var isTakingNote: Bool { isRecording || isSaving }
    var hasNote: Bool { isTakingNote || readyNote != nil }
}

// MARK: - Recording

extension VoiceRecorder {
    /// How the loudness is measured while it records.
    private enum Meter {
        static let interval = 0.08
        static let maximumLevelCount = 64
        /// What a silence measures, more or less, in decibels.
        static let silence: Float = -50
        /// How much louder a strong voice is.
        static let range: Float = 45
        /// A silence can still be seen.
        static let levels: ClosedRange<CGFloat> = 0.05...1

        static func level(ofPower power: Float) -> CGFloat {
            min(levels.upperBound, max(levels.lowerBound, CGFloat((power - silence) / range)))
        }
    }

    /// Records a note, once there is permission.
    ///
    /// - Returns: Whether it is recording.
    func start() async -> Bool {
        guard !hasNote, !isBusy, !Task.isCancelled else { return false }
        isBusy = true
        defer { isBusy = false }
        guard await AVAudioApplication.requestRecordPermission(), !Task.isCancelled,
            AVAudioApplication.shared.recordPermission == .granted, AVAudioSession.sharedInstance().isInputAvailable
        else { return false }
        // Off the main thread: taking the audio session can last a while.
        guard let recording = await Task.detached(operation: { NoteRecording.start() }).value else { return false }
        guard !Task.isCancelled else {
            await Self.discard(recording)
            return false
        }
        begin(recording)
        return true
    }

    /// Follows a note that started to record: its time, its loudness and its limit.
    func begin(_ recording: NoteRecording) {
        self.recording = recording
        levels = []
        remaining = recording.countdown.remaining()
        let meter = Timer(timeInterval: Meter.interval, repeats: true) { [weak self, weak recording] _ in
            Task { @MainActor in
                guard let self, let recording, self.recording === recording, !self.finishIfDue() else { return }
                self.addLevel(Meter.level(ofPower: recording.power()))
            }
        }
        RunLoop.main.add(meter, forMode: .common)
        self.meter = meter
    }

    private func addLevel(_ level: CGFloat) {
        levels.append(level)
        if levels.count > Meter.maximumLevelCount { levels.removeFirst(levels.count - Meter.maximumLevelCount) }
    }

    /// Ends the note if its time is up.
    ///
    /// The system ends it by itself: here it is only found out, by whoever comes first.
    @discardableResult
    func finishIfDue(at now: ContinuousClock.Instant = .now) -> Bool {
        guard let recording else { return false }
        let remaining = recording.countdown.remaining(at: now)
        if self.remaining != remaining { self.remaining = remaining }
        guard remaining == 0 else { return false }
        finish(recording)
        return true
    }
}

// MARK: - Ending it

extension VoiceRecorder {
    /// Stops the note that is being recorded, and saves it.
    ///
    /// - Parameter send: What to do once it is saved. It is not done if the time of the note was already up.
    /// - Returns: Whether there was a note to stop.
    @discardableResult
    func stop(then send: @escaping @MainActor () -> Void) -> Bool {
        guard !finishIfDue(), let recording else { return false }
        finish(recording, then: send)
        return true
    }

    /// Stops the note that is being recorded, and deletes it with the one that was ready.
    func cancel() {
        discardPending()
        guard let recording else { return }
        end()
        Task {
            await Self.discard(recording)
            isBusy = false
        }
    }

    private func finish(_ recording: NoteRecording, then send: (@MainActor () -> Void)? = nil) {
        let id = UUID()
        savingID = id
        end()
        Task {
            let result = await Self.save(recording)
            guard savingID == id else {
                if case .success(let note) = result { VoiceNote.discard(note) }
                isBusy = false
                return
            }
            if case .success(let note) = result { readyNote = note }
            savingID = nil
            isBusy = false
            switch result {
            case .success: send?()
            case .failure(let failure): onSaveFailure?(failure)
            }
        }
    }

    private func end() {
        isBusy = true
        meter?.invalidate()
        meter = nil
        recording = nil
    }

    private nonisolated static func save(_ recording: NoteRecording) async -> Result<URL, RecordingFile.Failure> {
        guard let note = await Task.detached(operation: { recording.stop() }).value else { return .failure(.cannotSave) }
        do {
            _ = try await RecordingFile.finish(note, as: .voice)
            return .success(note)
        } catch {
            VoiceNote.discard(note)
            return .failure(error as? RecordingFile.Failure ?? .invalidRecording)
        }
    }

    private nonisolated static func discard(_ recording: NoteRecording) async {
        await Task.detached {
            if let note = recording.stop() { VoiceNote.discard(note) }
        }.value
    }
}

// MARK: - The note that is ready

extension VoiceRecorder {
    /// Whether the words can go with this note, or without any.
    ///
    /// They never go without the one that is being recorded, or that is ready.
    func canSend(_ note: URL?) -> Bool {
        guard let note else { return !hasNote }
        return !isBusy && note == readyNote
    }

    /// Hands the note over to be sent.
    ///
    /// The queue makes its own copy. If it does not take it, the note stays here to be sent again or deleted.
    ///
    /// - Parameter enqueue: What puts it in the queue, and returns whether it did.
    /// - Returns: Whether it was taken.
    func submit(_ enqueue: (URL) -> Bool) -> Bool {
        guard !isBusy, let readyNote else { return false }
        guard enqueue(readyNote) else {
            hasFailedToSend = true
            return false
        }
        discardPending()
        return true
    }

    /// Lets go of the note without deleting it, for ``attach(_:)`` to bring it back.
    func detach() -> URL? {
        guard let note = readyNote else { return nil }
        hasFailedToSend = false
        readyNote = nil
        return note
    }

    func attach(_ note: URL?) {
        guard let note, !hasNote else { return }
        readyNote = note
    }

    /// Deletes the note that is ready, and the one that is being saved as soon as it is.
    func discardPending() {
        if savingID != nil { savingID = nil }
        if hasFailedToSend { hasFailedToSend = false }
        guard let readyNote else { return }
        VoiceNote.discard(readyNote)
        self.readyNote = nil
    }
}
#endif
