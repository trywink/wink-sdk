#if os(iOS)
import AVFoundation
import ReplayKit

/// Starting a movie.
extension OverlayModel {
    /// Starts to record, and asks first for the microphone if the user has not been asked yet.
    ///
    /// ReplayKit can still show a dialog of its own, where the user can choose to record only the screen.
    ///
    /// - Parameter area: What to record, in points of the window, or nil for everything.
    func startRecording(_ area: CGRect?) {
        guard screenRecording.canStart, !state.isHidden else { return }
        guard let request = screenRecording.requestSystemInput(access: microphoneAccess) else {
            beginRecording(area)
            return
        }
        Task { [weak self] in await self?.askForMicrophone(request, toRecord: area) }
    }

    private func askForMicrophone(_ request: UUID, toRecord area: CGRect?) async {
        guard screenRecording.permissionRequest == request, !state.isHidden else { return }
        let isGranted = await AVAudioApplication.requestRecordPermission()
        guard screenRecording.permissionRequest == request, !state.isHidden else { return }

        screenRecording.permissionResult(request, granted: isGranted, access: microphoneAccess)
        if screenRecording.isMicrophoneOn || screenRecording.access == .denied {
            beginRecording(area)
        } else {
            markedZone = nil
        }
    }

    private func beginRecording(_ area: CGRect?) {
        guard screenRecording.canStart, !state.isHidden else { return }
        // If it does not start, the area is to be marked again.
        defer { if screenRecording.canStart { markedZone = nil } }

        let recorder = RPScreenRecorder.shared()
        let isAvailable = recorder.isAvailable && !recorder.isRecording
        guard screenRecording.prepare(area: area, access: microphoneAccess, isAvailable: isAvailable) else { return }

        // The system keeps the last choice, and does not always show its dialog: it is said each time, on or off.
        recorder.isMicrophoneEnabled = screenRecording.isMicrophoneOn
        guard recorder.isMicrophoneEnabled == screenRecording.isMicrophoneOn else {
            recorder.isMicrophoneEnabled = false
            screenRecording.retry(access: microphoneAccess)
            return
        }

        let id = screenRecording.id
        recorder.startRecording { @Sendable error in
            let start = ContinuousClock.now
            let refusal = error.map(Self.refusal)
            Task { @MainActor in
                guard self.screenRecording.id == id else { return }
                let isMicrophoneOn = RPScreenRecorder.shared().isMicrophoneEnabled
                self.recordingStarted(refusal ?? .started(isMicrophoneOn: isMicrophoneOn), at: start)
            }
        }
    }

    /// Returns what the system answered when it did not start.
    private nonisolated static func refusal(_ error: any Error) -> ScreenRecording.SystemAnswer {
        let isDeclined = (error as NSError).code == RPRecordingErrorCode.userDeclined.rawValue
        return isDeclined ? .declined : .failed
    }

    private func recordingStarted(_ answer: ScreenRecording.SystemAnswer, at start: ContinuousClock.Instant) {
        if state.isHidden { cancelPreparation() }
        switch screenRecording.didStart(answer, access: microphoneAccess, at: start) {
        case .record:
            watchRecorder()
            startCountdown()
        case .discard:
            discardRecording()
        case .close:
            RPScreenRecorder.shared().isMicrophoneEnabled = false
            giveBackRecordingCard()
        case .retry:
            RPScreenRecorder.shared().isMicrophoneEnabled = false
            markedZone = nil
            screenRecording.retry(access: microphoneAccess)
        case .stale:
            break
        }
    }
}

// MARK: - While it records

extension OverlayModel {
    /// Follows what the system does with the movie.
    ///
    /// It can end it by itself, for example with a call.
    ///
    /// The delegate of the recorder is for the app, so Wink does not use it.
    private func watchRecorder() {
        let id = screenRecording.id
        let isMicrophoneOn = screenRecording.isMicrophoneOn
        let monitor = ScreenRecording.InputMonitor()
        inputMonitor = monitor

        let recorder = RPScreenRecorder.shared()
        let recording = recorder.observe(\.isRecording, options: [.initial, .new]) { @Sendable [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.screenRecording.id == id else { return }
                self.checkRecording()
            }
        }
        let microphone = recorder.observe(\.isMicrophoneEnabled, options: [.initial, .new]) { @Sendable [weak self] _, change in
            let isEnabled = change.newValue
            if !isMicrophoneOn, isEnabled == true { monitor.noteUnexpectedInput() }
            Task { @MainActor in
                guard let self, self.screenRecording.id == id else { return }
                self.refreshMicrophone(isEnabled: isEnabled)
            }
        }
        recorderObservations = [recording, microphone]
    }

    /// Counts the time of the movie, whatever is on the screen: a view can go while it records.
    private func startCountdown() {
        guard let countdown = screenRecording.countdown else { return }
        let id = screenRecording.id
        recordingTimer = Task { [weak self] in
            while !Task.isCancelled {
                guard let next = self?.recordingTick(id, at: .now, countdown: countdown) else { return }
                try? await Task.sleep(until: next, tolerance: .zero, clock: .continuous)
            }
        }
    }

    /// Updates the time left of the movie, and stops it when there is none.
    ///
    /// - Returns: When to do it again, or nil when the movie is over.
    @discardableResult
    func recordingTick(_ id: UUID, at now: ContinuousClock.Instant, countdown: RecordingCountdown) -> ContinuousClock.Instant? {
        guard screenRecording.id == id, screenRecording.phase == .recording else { return nil }
        guard !screenRecording.tick(id, at: now) else {
            stopRecording()
            return nil
        }
        return countdown.nextTick(after: now)
    }
}
#endif
