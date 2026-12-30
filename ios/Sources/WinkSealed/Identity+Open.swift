import Foundation
import WinkProtocol

/// Whose envelopes a reader opens.
@available(macOS 26, iOS 26, *)
public enum Trust: Sendable {
    /// The computer opens those of the devices that it let in.
    case host(devices: [PublicKeys])
    /// A device opens those of the computer that it is paired with.
    case device(host: PublicKeys)
}

/// An envelope that passed every check.
public struct OpenedEnvelope: Sendable {
    /// The envelope.
    public let envelope: Envelope
    /// The document that it carried, in JSON.
    public let document: Data
    /// With a presence, the time to compare the next one with.
    public let presenceAt: Date?
}

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Opens an envelope, after every check of docs/SEALED-FORMAT.md#opening in its order.
    ///
    /// Save the identifiers of what it opens together with what they brought, and give them back in `seen`. Keep the bytes that it
    /// refuses with ``SealError/future``, to try again later.
    ///
    /// - Parameters:
    ///   - bytes: The envelope.
    ///   - channel: The reader's channel.
    ///   - trust: Whose envelopes the reader opens.
    ///   - now: The reader's clock.
    ///   - seen: The identifiers that the reader has already acted on.
    ///   - latestForgotten: The time of the latest identifier that the reader no longer keeps in `seen`.
    ///   - presenceAt: The ``OpenedEnvelope/presenceAt`` of the last presence.
    /// - Returns: The envelope and its document.
    /// - Throws: The ``SealError`` of the first check that fails.
    public func open(
        _ bytes: Data,
        channel: Data,
        trust: Trust,
        now: Date,
        seen: Set<String>,
        latestForgotten: Date?,
        presenceAt: Date? = nil
    ) throws -> OpenedEnvelope {
        let envelope = try Envelope(bytes)
        try require(envelope.channel == channel, .wrongChannel)
        guard let sender = trust.sender(of: envelope) else { throw SealError.unknownSender }
        try sender.checkSignature(of: bytes, for: .envelope)

        try envelope.checkTime(now: now, latestForgotten: latestForgotten)
        try require(!seen.contains(envelope.id), .seen)
        guard let position = envelope.recipients.firstIndex(of: keys.kid) else { throw SealError.notAddressed }
        try require(trust.reads(envelope.kind), .wrongKind)

        let padded = try decryptBody(of: envelope, recipientAt: position)
        let document = try Envelope.unpadded(padded)
        let content = try SealedDocument(document)
        try require(content.agrees(with: envelope), .disagrees)
        guard envelope.kind == .presence, let time = content.presenceTime else {
            return OpenedEnvelope(envelope: envelope, document: document, presenceAt: nil)
        }

        let latest = now.addingTimeInterval(ClockTolerance.presence)
        if let presenceAt { try require(time > min(presenceAt, latest), .olderPresence) }
        return OpenedEnvelope(envelope: envelope, document: document, presenceAt: min(time, latest))
    }

    private func decryptBody(of envelope: Envelope, recipientAt position: Int) throws -> Data {
        let context = Envelope.contentKeyContext(channel: envelope.channel, id: envelope.id, recipient: keys.kid)
        do {
            let contentKey = try unwrap(envelope.wrappedContentKeys[position], info: Purpose.contentKey.label, aad: context)
            return try SealingSuite.decrypt(
                envelope.body,
                key: contentKey,
                nonce: Envelope.bodyNonce,
                authenticating: envelope.header
            )
        } catch {
            throw SealError.cannotOpen
        }
    }
}

// MARK: - Sender

@available(macOS 26, iOS 26, *)
extension Trust {
    /// Returns the keys of who says that sealed an envelope, when the reader trusts them.
    fileprivate func sender(of envelope: Envelope) -> PublicKeys? {
        switch self {
        case .host(let devices): devices.first { $0.kid == envelope.sender }
        case .device(let host): host.kid == envelope.sender ? host : nil
        }
    }

    /// Whether it is what the other side sends: a device, instructions; the computer, the rest.
    fileprivate func reads(_ kind: Envelope.Kind) -> Bool {
        switch self {
        case .host: kind == .instruction
        case .device: kind != .instruction
        }
    }
}

// MARK: - Clocks

/// How far apart the clocks of a sender and a reader may be, in seconds (docs/SEALED-FORMAT.md#clocks).
private enum ClockTolerance {
    /// Behind the reader's clock: the 7 days that Wink Cloud keeps an envelope, one more, and ten minutes.
    static let past: TimeInterval = 8 * 86_400 + 600
    /// Ahead of the reader's clock: a day and ten minutes.
    static let future: TimeInterval = 86_400 + 600
    /// How far ahead of the reader's clock a presence counts.
    static let presence: TimeInterval = 600
}

extension Envelope {
    /// Checks that it is neither from too long ago nor from later than the reader's clock can be wrong by.
    fileprivate func checkTime(now: Date, latestForgotten: Date?) throws {
        let isRecent = time >= now.addingTimeInterval(-ClockTolerance.past)
        let isAfterForgotten = latestForgotten.map { time > $0 } ?? true
        try require(isRecent && isAfterForgotten, .stale)
        try require(time <= now.addingTimeInterval(ClockTolerance.future), .future)
    }
}
