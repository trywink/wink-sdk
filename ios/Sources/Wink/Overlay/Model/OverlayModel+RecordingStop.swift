#if os(iOS)
import ReplayKit
import UIKit
import WinkProtocol

/// Ending a movie: saved for the card, or thrown away.
extension OverlayModel {
    /// A movie that the system is saving, as it was when it stopped.
    private struct Movie {
        let file: URL
        let isSilent: Bool
        /// What was recorded, or nil for everything.
        let zone: Instruction.Recording.Zone?
        let view: Instruction.View
    }

    /// Stops the movie, and opens the card with it.
    func stopRecording() {
        guard screenRecording.stop() else { return }
        let recorder = RPScreenRecorder.shared()
        let hasUnexpectedSound = !screenRecording.isMicrophoneOn && (recorder.isMicrophoneEnabled || inputMonitor.hasUnexpectedInput)
        guard !hasUnexpectedSound else {
            discardRecording()
            return
        }
        recorderObservations.removeAll()
        recorder.isMicrophoneEnabled = false

        let id = screenRecording.id
        let movie = Movie(
            file: RecordingFile.movie(in: Wink.folder),
            isSilent: !screenRecording.isMicrophoneOn,
            zone: screenRecording.area.map(Instruction.Recording.Zone.init),
            view: Self.currentView
        )
        pendingMovie = movie.file
        recorder.stopRecording(withOutput: movie.file) { @Sendable error in
            let isSaved = error == nil
            Task { @MainActor in
                guard self.screenRecording.id == id, self.pendingMovie == movie.file else { return }
                self.pendingMovie = nil
                await self.finishRecording(movie, isSaved: isSaved)
            }
        }
    }

    private static var currentView: Instruction.View {
        let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }
        let size = windows.first?.bounds.size ?? .zero
        return Instruction.View(width: size.width, height: size.height, scale: UIScreen.main.scale)
    }

    /// Opens the card with the movie, or says that it could not be saved.
    private func finishRecording(_ movie: Movie, isSaved: Bool) async {
        do {
            guard isSaved else { throw RecordingFile.Failure.cannotSave }
            let duration = try await RecordingFile.finish(movie.file, as: .video, silent: movie.isSilent)
            let recording = Instruction.Recording(kind: "screen", zone: movie.zone, duration: duration)
            screenRecording = ScreenRecording()
            composeRecording(movie.file, details: AttachmentDetails(recording: recording, view: movie.view))
        } catch {
            RecordingFile.discardMovie(movie.file, in: Wink.folder)
            endWithoutRecording(error as? RecordingFile.Failure ?? .invalidRecording)
        }
    }

    /// Opens the card with a movie, for what the movie was started from.
    ///
    /// Words and pictures made while it recorded stay with their own draft.
    func composeRecording(_ file: URL, details: AttachmentDetails) {
        let conversationID = takeRecordingCard()
        isOpen = false
        compose(file, details: details, inConversation: conversationID)
    }
}

// MARK: - Without a movie

extension OverlayModel {
    /// Goes back to what was open, and says why there is no movie.
    private func endWithoutRecording(_ failure: RecordingFile.Failure) {
        screenRecording = ScreenRecording()
        giveBackRecordingCard()
        recordingFailure = failure
    }

    /// Finds out whether the system has ended the movie by itself, as it keeps nothing of it.
    func checkRecording() {
        guard screenRecording.phase == .recording, !RPScreenRecorder.shared().isRecording else { return }
        recorderObservations.removeAll()
        RPScreenRecorder.shared().isMicrophoneEnabled = false
        endWithoutRecording(.cannotSave)
    }

    /// Stops the movie and throws it away: it was cancelled as it started, or it has a sound that nobody asked for.
    func discardRecording() {
        let id = screenRecording.id
        recorderObservations.removeAll()
        let recorder = RPScreenRecorder.shared()
        recorder.isMicrophoneEnabled = false
        recorder.stopRecording { @Sendable _, _ in
            Task { @MainActor in
                guard self.isEnding(id) else { return }
                RPScreenRecorder.shared().discardRecording { @Sendable in
                    Task { @MainActor in
                        if self.isEnding(id) { self.recordingDiscarded() }
                    }
                }
            }
        }
    }

    private func isEnding(_ id: UUID) -> Bool {
        screenRecording.id == id && screenRecording.phase == .stopping
    }

    private func recordingDiscarded() {
        let canTryAgain = screenRecording.notice != nil && !state.isHidden
        if canTryAgain {
            screenRecording.retry(access: microphoneAccess)
        } else {
            screenRecording = ScreenRecording()
            giveBackRecordingCard()
        }
    }
}
#endif
