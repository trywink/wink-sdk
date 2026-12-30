import Foundation
import WinkProtocol

/// What Wink Cloud answers, by what was asked (docs/PROTOCOL.md#requests).
///
/// A field that does not come is nil, and who asked says whether it can do without it.
enum RelayAnswer {
    /// To opening a session: a challenge first, and then the token for having signed it.
    struct Session: Decodable {
        let challenge: String?
        let token: String?
        let expires: Date?
        let policy: RelayPolicy?
        /// Whether the device waits for the computer (`pending`) or is in (`enrolled`).
        let state: String?
    }

    /// To what waits for this device.
    struct Page: Decodable {
        let host: Host?
        let envelopes: [Delivery]?
        /// Whether there is more after these.
        let more: Bool?

        struct Host: Decodable {
            let connected: Bool
            let since: Date?
        }

        struct Delivery: Decodable {
            let n: UInt64
            /// Its bytes, in base64url.
            let envelope: String
        }
    }

    /// To an instruction, or to what replaces it.
    struct Posted: Decodable {
        let id: String?
        let expires: Date?
        /// Whether it was taken from the quota.
        let counted: Bool?
        var usage: Usage?
    }

    /// To a file that is going to be uploaded.
    struct Upload: Decodable {
        let id: String?
        let partSize: Int?
        /// Where each part goes.
        let parts: [String]?
        /// The other addresses that parts may go to while the app is not on the screen.
        let backgroundUploadOrigins: [String]?
    }

    /// To what is left of the week's quota.
    struct Usage: Decodable {
        let media: Int?
        let mediaLimit: Int?
        let messages: Int?
        let limit: Int?
        let resetAt: Date?
        var aliases: Aliases?
        var host: Page.Host?
    }

    /// To the names of the account and of this device.
    struct Aliases: Decodable {
        let channel: String?
        let account: DeviceAliases.Entry?
        let devices: [DeviceAliases.Entry]?
    }

    /// To anything that it refuses.
    struct Refused: Decodable {
        let error: String?
        let cap: String?
        let retryAt: Date?
        let now: Date?
    }

    /// A message on the socket.
    ///
    /// The one that brings a token is read as a ``Session``.
    struct SocketMessage: Decodable {
        /// What the message is.
        let t: String?
        var error: String?
        var retryAt: Date?
        /// Whether the computer is connected, and since when that is so.
        let connected: Bool?
        let since: Date?
    }

    /// To what is only done, where nothing is read.
    struct Done: Decodable {}
}

extension RelayAnswer {
    /// Reads an answer.
    ///
    /// An empty one has no fields.
    static func decode<Answer: Decodable>(_ type: Answer.Type = Answer.self, from data: Data) throws -> Answer {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        return try decoder.decode(type, from: data.isEmpty ? Data("{}".utf8) : data)
    }
}
