import Foundation

// What the computer signs for a device that it lets in, and what it signs to make a channel
// (docs/SEALED-FORMAT.md#the-enrolment).

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Makes the certificate of a device that this computer lets in.
    ///
    /// - Parameters:
    ///   - enrolment: What the device sent, already checked.
    ///   - issued: The time, in milliseconds since 1970.
    /// - Returns: The certificate, for Wink Cloud.
    /// - Throws: An error when it cannot be signed.
    public func certificate(_ enrolment: Enrolment, issued: UInt64) throws -> Data {
        var certificate = SealingSuite.formatAndSuite + [PublicKeys.deviceRole]
        certificate += enrolment.channel + enrolment.device.kid
        certificate += Data(bigEndian: issued)
        certificate += enrolment.device.bytes
        return try signed(certificate, for: .certificate)
    }

    /// Makes what this computer sends to make a channel: its public keys, signed.
    public func channelRequest() throws -> Data {
        try signed(SealingSuite.formatAndSuite + keys.bytes, for: .channelRequest)
    }
}

@available(macOS 26, iOS 26, *)
extension PublicKeys {
    /// The only role that a certificate gives.
    fileprivate static let deviceRole: UInt8 = 1

    /// Checks a certificate that this computer signed for a device.
    ///
    /// - Parameters:
    ///   - bytes: The certificate.
    ///   - channel: The channel that it must be for.
    ///   - device: The kid that it must be for.
    /// - Returns: The keys of the device.
    /// - Throws: The ``SealError`` of the first check that fails.
    public func certificate(_ bytes: Data, channel: Data, device: Data) throws -> PublicKeys {
        var reader = ByteReader(bytes)
        try reader.readFormatAndSuite(ofObjectWith: ByteCount.certificate)
        try require(try reader.readInteger(UInt8.self) == Self.deviceRole)
        try require(try reader.read(ByteCount.identifier) == channel, .wrongChannel)
        try require(try reader.read(ByteCount.identifier) == device, .wrongKeys)
        _ = try reader.readInteger(UInt64.self)
        try checkSignature(of: bytes, for: .certificate)

        let keys = try PublicKeys(signing: reader.read(ByteCount.signingKey), receiving: reader.read(ByteCount.receivingKey))
        try require(keys.kid == device, .wrongKeys)
        return keys
    }
}
