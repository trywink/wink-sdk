import CoreGraphics
import Foundation

/// A visit to the recording of the screen, from the choice of what to record until there is a movie or there is none.
///
/// Each one has its own permission for the microphone: what was chosen for a movie is never used for the next.
struct ScreenRecording {
    enum Phase {
        case idle
        /// The user is choosing what to record.
        case picking
        /// The system was asked to record, and has not answered yet.
        case starting
        /// It is no longer wanted, but the system still has to answer.
        case cancelled
        case recording
        /// The movie is being saved, or thrown away.
        case stopping
    }

    /// What the user is told while they choose.
    enum Notice {
        case microphoneOff, startFailed
    }

    let id = UUID()
    private(set) var phase: Phase = .idle
    private(set) var access: MicrophoneAccess = .unavailable
    private(set) var isMicrophoneOn = false
    /// The request for the microphone that the user has not answered yet.
    private(set) var permissionRequest: UUID?
    private(set) var notice: Notice?
    /// What is recorded, in points of the window, or nil when it is everything.
    private(set) var area: CGRect?
    /// There is one from the moment the movie starts.
    private(set) var countdown: RecordingCountdown?
    /// The seconds left.
    private(set) var remaining = RecordingCountdown.Limit.video.seconds

    var canStart: Bool { phase == .picking && permissionRequest == nil }

    /// Starts a visit, unless there is one.
    mutating func open(access: MicrophoneAccess) {
        guard phase == .idle else { return }
        self = ScreenRecording()
        self.access = access
        phase = .picking
    }

    /// Starts another visit after one that could not record, and says so.
    mutating func retry(access: MicrophoneAccess) {
        self = ScreenRecording()
        open(access: access)
        notice = .startFailed
    }

    /// Ends the visit before there is a movie.
    ///
    /// One that the system has not answered yet stays until it does, so that its answer is not taken for that of the next.
    mutating func cancel() {
        switch phase {
        case .picking:
            self = ScreenRecording()
        case .starting, .cancelled:
            isMicrophoneOn = false
            phase = .cancelled
            notice = nil
        case .stopping:
            notice = nil
        case .idle, .recording:
            break
        }
    }
}

// MARK: - The microphone

extension ScreenRecording {
    /// What this device lets be done with the microphone.
    enum MicrophoneAccess {
        case unavailable, denied
        /// The user has not been asked yet.
        case ask
        case granted

        /// Whether it can be turned on, even if the user has to be asked first.
        var isPossible: Bool { self == .ask || self == .granted }
    }

    var canSelectMicrophone: Bool { canStart && access.isPossible }

    /// Takes a change in what can be done with the microphone.
    ///
    /// One that is lost before the movie starts is not turned on again if it comes back. A movie under way goes on.
    mutating func refresh(_ access: MicrophoneAccess) {
        self.access = access
        let isLost = isMicrophoneOn && access != .granted
        if phase == .starting, isLost {
            phase = .cancelled
            isMicrophoneOn = false
            notice = .microphoneOff
        } else if phase == .picking, isLost || !access.isPossible {
            if isMicrophoneOn || permissionRequest != nil { notice = .microphoneOff }
            isMicrophoneOn = false
            // A denial can be seen here before the request is answered: it stays, and its tap still starts a movie without sound.
            if access != .denied { permissionRequest = nil }
        }
    }

    /// Turns the microphone on if it can be, for this movie only.
    ///
    /// - Returns: The request to make to the user, if they have not been asked yet.
    mutating func requestSystemInput(access: MicrophoneAccess) -> UUID? {
        guard canStart else { return nil }
        return selectMicrophone(access.isPossible, access: access)
    }

    /// Turns the microphone on or off.
    ///
    /// - Returns: The request to make to the user, if they have not been asked yet.
    mutating func selectMicrophone(_ isOn: Bool, access: MicrophoneAccess) -> UUID? {
        guard phase == .picking else { return nil }
        refresh(access)
        guard !isOn || canSelectMicrophone else { return nil }
        notice = nil
        isMicrophoneOn = isOn && access == .granted
        permissionRequest = isOn && access == .ask ? UUID() : nil
        return permissionRequest
    }

    /// Takes what the user answered to a request, if it is still the one that waits.
    mutating func permissionResult(_ request: UUID, granted: Bool, access: MicrophoneAccess) {
        guard phase == .picking, request == permissionRequest else { return }
        permissionRequest = nil
        refresh(access)
        isMicrophoneOn = granted && access == .granted
        if !isMicrophoneOn { notice = .microphoneOff }
    }
}

// MARK: - Starting

extension ScreenRecording {
    /// What the system answered when it was asked to record.
    enum SystemAnswer: Equatable {
        /// It is recording, with the microphone as the user left it in its dialog.
        case started(isMicrophoneOn: Bool)
        /// The user said no.
        case declined
        case failed
    }

    /// What to do after the system answers.
    enum StartResult {
        /// The movie is under way.
        case record
        /// Something is being recorded that was not asked for: it has to be stopped and thrown away.
        case discard
        /// Nothing is recorded, and the user can choose again.
        case retry
        case close
        /// The answer is not for this visit.
        case stale
    }

    /// Gets ready to ask the system, at the tap that starts the movie.
    ///
    /// - Parameters:
    ///   - area: What is recorded, or nil when it is everything.
    ///   - access: What can be done with the microphone now.
    ///   - isAvailable: Whether the system can record.
    /// - Returns: Whether to ask it. When the microphone was just lost it says so first, and the user decides.
    mutating func prepare(area: CGRect?, access: MicrophoneAccess, isAvailable: Bool) -> Bool {
        guard canStart else { return false }
        let wasMicrophoneOn = isMicrophoneOn
        refresh(access)
        guard isMicrophoneOn == wasMicrophoneOn else { return false }
        guard isAvailable else {
            isMicrophoneOn = false
            notice = .startFailed
            return false
        }
        notice = nil
        self.area = area
        phase = .starting
        return true
    }

    /// Takes the answer of the system.
    ///
    /// Its dialog can turn the microphone on or off, and it has the last word while there is permission. A permission that is
    /// gone, or a visit that was cancelled, is never taken for a choice of recording without sound.
    ///
    /// - Parameters:
    ///   - answer: The answer.
    ///   - access: What can be done with the microphone now.
    ///   - start: When it started to record.
    /// - Returns: What to do next.
    mutating func didStart(_ answer: SystemAnswer, access: MicrophoneAccess, at start: ContinuousClock.Instant = .now) -> StartResult {
        guard phase == .starting || phase == .cancelled else { return .stale }
        if case .started(let isOn) = answer, phase == .starting, access == .granted, self.access.isPossible { isMicrophoneOn = isOn }
        refresh(access)
        if phase == .starting, answer == .started(isMicrophoneOn: isMicrophoneOn) {
            phase = .recording
            countdown = RecordingCountdown(.video, at: start)
            return .record
        }
        let canRetry = answer != .declined && (phase == .starting || notice != nil)
        isMicrophoneOn = false
        if case .started = answer {
            phase = .stopping
            notice = canRetry ? .startFailed : nil
            return .discard
        }
        self = ScreenRecording()
        return canRetry ? .retry : .close
    }
}

// MARK: - While it records

extension ScreenRecording {
    /// What to do with a movie when something of the microphone changes.
    enum MicrophoneAction {
        case keep, stop, discard
    }

    /// Says what to do with the movie under way.
    ///
    /// It stops if its microphone can no longer be used, or if the pairing is gone. That the computer takes no more voice notes
    /// does not matter to it. One without sound whose microphone turns on by itself is thrown away.
    func microphoneAction(support: Support, hasPermission: Bool, hasInput: Bool, isOn: Bool) -> MicrophoneAction {
        guard phase == .recording else { return .keep }
        guard isMicrophoneOn else { return isOn ? .discard : .keep }
        let canGoOn = !support.isRevoked && hasPermission && hasInput && isOn
        return canGoOn ? .keep : .stop
    }

    /// Updates the seconds left of a movie, if it is still the one under way.
    ///
    /// - Returns: Whether there are none.
    mutating func tick(_ id: UUID, at now: ContinuousClock.Instant) -> Bool {
        guard id == self.id, phase == .recording, let countdown else { return false }
        remaining = min(remaining, countdown.remaining(at: now))
        return remaining == 0
    }

    /// Ends the movie, and returns whether there was one under way.
    mutating func stop() -> Bool {
        guard phase == .recording else { return false }
        if let countdown { remaining = min(remaining, countdown.remaining()) }
        phase = .stopping
        return true
    }
}
