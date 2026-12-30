import Foundation
import UniformTypeIdentifiers

@available(iOS 26, macOS 26, *)
extension WinkMedia {
    /// The types of attachment, each with its own limits.
    enum Kind: String, Codable, Sendable {
        case video, audio, screenshot
    }

    // What Wink Cloud answers to an attachment that it does not take, said here before it is asked.
    static let invalid = RelayFailure(status: 400, code: Refusal.MediaError.invalid.rawValue)
    static let tooLong = RelayFailure(status: 413, code: Refusal.MediaError.duration.rawValue)
    static let tooLarge = RelayFailure(status: 413, code: Refusal.MediaError.size.rawValue)
}

// MARK: - Its limits

@available(iOS 26, macOS 26, *)
extension WinkMedia.Kind {
    /// How long it may last, in milliseconds.
    var maxDurationMs: Int {
        1000 * (self == .audio ? SessionPolicy.display.audioSeconds : SessionPolicy.display.videoSeconds)
    }

    /// How many bytes all those of this type in a message may have once they are sealed, with the message.
    var maxBytes: Int {
        switch self {
        case .video: SessionPolicy.display.video
        case .audio: SessionPolicy.display.audio
        case .screenshot: SessionPolicy.display.screenshot
        }
    }
}

// MARK: - Which one it is

@available(iOS 26, macOS 26, *)
extension WinkMedia.Kind {
    /// Tells the type of an attachment by its name and its content type, which must agree.
    ///
    /// - Throws: ``WinkMedia/invalid`` when they do not, or when it is not of any of these types.
    init(name: String, contentType: String) throws {
        let contentType = contentType.lowercased()
        let named = Self(fileExtension: (name as NSString).pathExtension.lowercased())
        let isUndeclared = contentType == "application/octet-stream"
        let declared = isUndeclared ? named : Self(contentType: contentType)
        guard let declared, named == nil || named == declared else { throw WinkMedia.invalid }
        self = declared
    }

    private init?(contentType: String) {
        if contentType.hasPrefix("video/") {
            self = .video
        } else if contentType.hasPrefix("audio/") {
            self = .audio
        } else if contentType.hasPrefix("image/") {
            self = .screenshot
        } else {
            return nil
        }
    }

    private init?(fileExtension: String) {
        // Said here, whatever the system knows of them.
        switch fileExtension {
        case "webm": self = .video
        case "ogg": self = .audio
        default:
            guard let type = UTType(filenameExtension: fileExtension) else { return nil }
            if type.conforms(to: .movie) {
                self = .video
            } else if type.conforms(to: .audio) {
                self = .audio
            } else if type.conforms(to: .image) {
                self = .screenshot
            } else {
                return nil
            }
        }
    }
}
