/// What a message may measure, as the plan of a channel says (docs/PROTOCOL.md#what-a-message-may-measure).
///
/// Wink Cloud gives it with each session. Each channel has its own, so whatever decodes or checks a message does it inside
/// ``current``.
public struct RelayPolicy: Codable, Sendable, Equatable {
    /// The most characters of a text.
    public let textCharacters: Int
    /// The most bytes of a text, in UTF-8.
    public let textBytes: Int
    /// The most bytes of a message without files, once sealed.
    public let textWireBytes: Int
    /// The most bytes of a video, once sealed.
    public let video: Int
    /// The most bytes of a capture, once sealed.
    public let screenshot: Int
    /// The most bytes of a voice note, once sealed.
    public let audio: Int
    /// The most seconds of a video.
    public let videoSeconds: Int
    /// The most seconds of a voice note.
    public let audioSeconds: Int

    /// The limits of the message in hand, or nil outside one.
    @TaskLocal public static var current: RelayPolicy?

    /// The limits until the first session brings its own.
    public static let bootstrap = RelayPolicy(
        textCharacters: 280,
        textBytes: 5_000,
        textWireBytes: 10_000,
        video: 8_000_000,
        screenshot: 5_000_000,
        audio: 1_000_000,
        videoSeconds: 45,
        audioSeconds: 60
    )

    /// Whether every limit is a number that Wink can work with.
    public var isValid: Bool {
        let sizes = [textCharacters, textBytes, textWireBytes, video, screenshot, audio]
        let durations = [videoSeconds, audioSeconds]
        return sizes.allSatisfy { (1...Int(Int32.max)).contains($0) }
            && durations.allSatisfy { (1...Int(UInt16.max)).contains($0) }
    }
}
