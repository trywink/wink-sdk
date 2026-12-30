import Combine
import os

extension ScreenRecording {
    /// What the other side allows: whether the computer takes voice notes, and whether this device is still paired.
    struct Support: Equatable {
        let hasVoice: Bool
        let isRevoked: Bool

        /// Whether the microphone can be offered.
        var isOffered: Bool { hasVoice && !isRevoked }

        /// Publishes each change, of either of the two.
        static func changes(
            handles: Published<RelayHandles>.Publisher,
            isRevoked: Published<Bool>.Publisher
        ) -> AnyPublisher<Self, Never> {
            handles.map(\.voice)
                .combineLatest(isRevoked)
                .map { Self(hasVoice: $0, isRevoked: $1) }
                .removeDuplicates()
                .dropFirst()
                .eraseToAnyPublisher()
        }
    }

    /// Remembers that the microphone was on in a movie without sound, even if it was only for a moment.
    ///
    /// The system says it on a thread of its own, and a stop could come before the main one hears of it.
    struct InputMonitor: Sendable {
        private let wasOn = OSAllocatedUnfairLock(initialState: false)

        var hasUnexpectedInput: Bool { wasOn.withLock { $0 } }

        func noteUnexpectedInput() { wasOn.withLock { $0 = true } }
    }
}
