import Foundation

/// How long a recording still has, from the moment that it started.
///
/// The dialogs of the system cost it nothing, nor does a change of the time of day. The time that the device sleeps does count.
struct RecordingCountdown: Sendable {
    let start: ContinuousClock.Instant
    let limit: Limit

    var deadline: ContinuousClock.Instant { start + .seconds(limit.seconds) }

    init(_ limit: Limit, at start: ContinuousClock.Instant = .now) {
        self.start = start
        self.limit = limit
    }

    /// Returns the seconds left, rounded up: there is one until the very end.
    func remaining(at now: ContinuousClock.Instant = .now) -> Int {
        guard now > start else { return limit.seconds }
        guard now < deadline else { return 0 }
        return limit.seconds - Int(start.duration(to: now).components.seconds)
    }

    /// Returns when the seconds left change next, or nil once there are none.
    ///
    /// It counts from the start, so that one that comes late delays none of the others.
    func nextTick(after now: ContinuousClock.Instant) -> ContinuousClock.Instant? {
        let remaining = remaining(at: now)
        return remaining == 0 ? nil : deadline - .seconds(remaining - 1)
    }
}

// MARK: - The limits

extension RecordingCountdown {
    /// What is recorded, and for how many seconds at most: what Wink Cloud says when it is asked for.
    struct Limit: Sendable {
        enum Kind {
            case video, voice
        }

        let kind: Kind
        let seconds: Int

        static var video: Self { Self(kind: .video, seconds: SessionPolicy.display.videoSeconds) }
        static var voice: Self { Self(kind: .voice, seconds: SessionPolicy.display.audioSeconds) }

        /// Returns the whole seconds that have passed, up to the last one while it is being saved.
        func elapsed(remaining: Int) -> Int {
            seconds - min(seconds, max(0, remaining))
        }
    }
}
