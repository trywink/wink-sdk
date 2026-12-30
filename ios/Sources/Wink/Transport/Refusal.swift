import Foundation

/// Why the other side refused something, and when to try again if it said (docs/PROTOCOL.md#errors).
struct Refusal: Sendable, Equatable {
    var reason: Reason
    /// The other side's own code.
    var code: String?
    /// When to try again.
    var retryAt: Date?
    /// Which limit was reached.
    var cap: SendCap?
    /// How far ahead of this device's clock the other side's is, when the identifier is too old.
    var resendOffset: TimeInterval?

    init(_ reason: Reason, code: String? = nil, retryAt: Date? = nil, cap: SendCap? = nil) {
        self.reason = reason
        self.code = code
        self.retryAt = retryAt
        self.cap = cap
    }
}

// MARK: - Reasons

extension Refusal {
    enum Reason: Sendable, Equatable {
        /// One of the plan's limits was reached. It opens again at ``Refusal/retryAt``.
        case overCap
        /// Too many tasks are open, or the files of others take all the room.
        ///
        /// It does not end the instruction, which waits on the device and goes when one of the others ends.
        case tooManyOpen
        /// The message or a file is larger than what is taken.
        case tooLarge
        case mediaTooLong
        case invalidMedia
        /// The account is not active.
        case notActive
        /// This device is not paired with the computer, or no longer is.
        case notPaired
        /// It cannot be sealed: its text does not fit in one envelope, for example.
        case cannotSeal
        /// It was written too long ago, and goes only if the person sends it again.
        case idTooOld
        /// Any other: ``Refusal/code`` says which.
        case other
    }

    /// The codes that decide something besides the reason.
    enum Code {
        /// The task that it follows was withdrawn.
        static let withdrawn = "withdrawn"
        /// The text is longer than what fits in an envelope.
        static let textTooLong = "text_too_long"
        /// The message itself is too large.
        ///
        /// A file has a code of its own.
        static let messageTooLarge = "too_large"
        /// The files of the day are spent.
        static let fileBudget = "file_budget"
        /// Said here: the video waits to know what the computer opens.
        static let waitingForVideoPresence = "awaiting_video_presence"
        /// Said here: this one failed by itself, and the others go meanwhile.
        static let retryingAlone = "retrying_alone"
    }

    /// The limit that was reached, when that is why.
    var limit: SendCap? {
        if code == Code.fileBudget { return .files }
        return reason == .overCap ? cap ?? .unspecified : nil
    }

    /// An instruction that failed by itself.
    ///
    /// The transport tries it again after its own wait.
    static func retrying(at date: Date) -> Self {
        .init(.other, code: Code.retryingAlone, retryAt: date)
    }
}

// MARK: - Files

extension Refusal {
    /// What is wrong with a file.
    ///
    /// Waiting does not mend it.
    enum MediaError: String, Codable {
        case size = "file_too_large"
        case duration = "media_too_long"
        case invalid = "invalid_media"

        var refusal: Refusal {
            switch self {
            case .size: Refusal(.tooLarge, code: rawValue)
            case .duration: Refusal(.mediaTooLong, code: rawValue)
            case .invalid: Refusal(.invalidMedia, code: rawValue)
            }
        }
    }
}

/// A limit of what can be sent, as Wink Cloud names it.
enum SendCap: String, Sendable {
    case day, month, recordings, files, unspecified
    case weeklyMedia = "weekly_media"
    case weeklyText = "weekly_text"
    /// Paused by Wink Cloud for everybody: no plan opens it.
    case serviceMedia = "service_media"
    case serviceTasks = "service_tasks"
    /// The files that wait for the computer take all the room of the account. It opens when one of them goes.
    case space
}
