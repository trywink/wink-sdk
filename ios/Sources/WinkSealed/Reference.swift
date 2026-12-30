import Foundation

/// What the computer hands to a device so that it can take an invitation (docs/SEALED-FORMAT.md#the-invitation).
///
/// Whoever has it can enter the channel once, so it goes from one to the other encrypted.
public struct Reference: Sendable {
    /// The channel that it leads to.
    public let channel: Data
    /// The kid of the computer.
    public let hostKid: Data
    /// What proves that somebody has it, which Wink Cloud never sees.
    public let secret: Data

    init(channel: Data, hostKid: Data, secret: Data) {
        self.channel = channel
        self.hostKid = hostKid
        self.secret = secret
    }

    /// The identifier of its invitation at Wink Cloud.
    public var id: Data {
        SealingSuite.digest(Purpose.invitationIdentifier.label + [0] + secret).prefix(ByteCount.identifier)
    }

    /// What tells Wink Cloud that a device has the secret, without saying it.
    var tag: Data {
        SealingSuite.authenticationCode(for: Purpose.cloudTag.label, secret: secret).prefix(ByteCount.invitationTag)
    }
}

// MARK: - Text

extension Reference {
    private static let prefix = "WINK1-"
    private static let characterCount = 83

    /// How it is written: `WINK1-` and its bytes in base32.
    public var text: String { Self.prefix + Base32.encode(channel + hostKid + secret) }

    /// Reads a reference.
    ///
    /// - Throws: ``SealError/badReference`` when it is written in any other way than ``text``.
    public init(_ text: String) throws {
        let hasItsForm = text.utf8.count == Self.characterCount && text.hasPrefix(Self.prefix)
        guard hasItsForm, let bytes = Base32.decode(text.dropFirst(Self.prefix.count)) else { throw SealError.badReference }

        var reader = ByteReader(bytes)
        try self.init(
            channel: reader.read(ByteCount.identifier),
            hostKid: reader.read(ByteCount.identifier),
            secret: reader.read(ByteCount.invitationSecret)
        )
    }
}
