import Foundation

/// An invitation to a channel, checked by the device that takes it (docs/SEALED-FORMAT.md#the-invitation).
@available(macOS 26, iOS 26, *)
public struct Invitation: Sendable {
    /// What it was checked against.
    public let reference: Reference
    /// The keys of the computer, which is the only one that the device will trust from now on.
    public let host: PublicKeys
    /// When it stops being good, in milliseconds since 1970.
    public let expires: UInt64

    /// Checks an invitation, in the order that the format gives.
    ///
    /// - Parameters:
    ///   - bytes: The invitation, as Wink Cloud gives it.
    ///   - reference: What the computer handed to the device.
    ///   - now: The time, in milliseconds since 1970.
    /// - Throws: The ``SealError`` of the first check that fails.
    public init(_ bytes: Data, reference: Reference, now: UInt64) throws {
        var reader = ByteReader(bytes)
        try reader.readFormatAndSuite(ofObjectWith: ByteCount.invitation)
        try require(try reader.read(Self.roleAndUses.count) == Self.roleAndUses)
        try require(try reader.read(ByteCount.identifier) == reference.channel, .wrongChannel)

        let id = try reader.read(ByteCount.identifier)
        expires = try reader.readInteger(UInt64.self)
        let tagDigest = try reader.read(ByteCount.digest)
        let signingKey = try reader.read(ByteCount.signingKey)
        let kid = SealingSuite.digest(signingKey).prefix(ByteCount.identifier)
        try require(kid == reference.hostKid, .wrongHost)
        host = try PublicKeys(signing: signingKey, receiving: reader.read(ByteCount.receivingKey))
        try host.checkSignature(of: bytes, for: .invitation)

        let isMadeFromSecret = id == reference.id && tagDigest == SealingSuite.digest(reference.tag)
        try require(isMadeFromSecret, .wrongSecret)
        try require(now < expires, .expired)
        self.reference = reference
    }

    /// Whoever takes it becomes a device, and it serves once.
    fileprivate static let roleAndUses = Data([1, 1])
}

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Makes an invitation to a channel of this computer.
    ///
    /// - Parameters:
    ///   - channel: The channel.
    ///   - now: The time, in milliseconds since 1970.
    ///   - expires: When it stops being good, at most a day from `now`.
    /// - Returns: The reference, for the device, and the bytes of the invitation, for Wink Cloud.
    /// - Throws: ``SealError/malformed`` when `expires` is not within a day from `now`.
    public func invite(channel: Data, now: UInt64, expires: UInt64) throws -> (reference: Reference, bytes: Data) {
        let longest: UInt64 = 86_400_000
        try require(channel.count == ByteCount.identifier && expires > now && expires - now <= longest)

        let secret = SealingSuite.randomBytes(ByteCount.invitationSecret)
        let reference = Reference(channel: channel, hostKid: keys.kid, secret: secret)
        var invitation = SealingSuite.formatAndSuite + Invitation.roleAndUses
        invitation += channel + reference.id
        invitation += Data(bigEndian: expires)
        invitation += SealingSuite.digest(reference.tag)
        invitation += keys.bytes
        return (reference, try signed(invitation, for: .invitation))
    }
}
