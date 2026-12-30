import Foundation

/// What a device sent to enter a channel, checked by the computer (docs/SEALED-FORMAT.md#the-enrolment).
@available(macOS 26, iOS 26, *)
public struct Enrolment: Sendable {
    /// The channel that it enters.
    public let channel: Data
    /// The identifier of the invitation that it used.
    public let invitation: Data
    /// Its keys.
    public let device: PublicKeys
    /// Its name.
    public let name: String
}

/// An invitation that the computer made, as it keeps it.
public struct PendingInvitation: Sendable {
    /// When it stops being good, in milliseconds since 1970.
    public let expires: UInt64
    /// The secret of its ``Reference``, or nil once somebody has used it.
    public let secret: Data?

    /// Creates an invitation that waits for a device.
    public init(expires: UInt64, secret: Data?) {
        self.expires = expires
        self.secret = secret
    }
}

// MARK: - The device

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Makes what this device sends to take an invitation.
    ///
    /// - Parameters:
    ///   - invitation: The invitation, already checked.
    ///   - name: What the computer will call the device, at most 64 bytes of UTF-8. Wink Cloud cannot read it.
    /// - Returns: The enrolment, for Wink Cloud.
    /// - Throws: ``SealError/badLabel`` when the name does not fit.
    public func enrol(_ invitation: Invitation, name: String) throws -> Data {
        let nameBytes = Data(name.utf8)
        try require(nameBytes.count <= ByteCount.deviceName && !nameBytes.contains(0), .badLabel)
        let paddedName = nameBytes + Data(count: ByteCount.deviceName - nameBytes.count)

        let reference = invitation.reference
        let proven = Self.provenBytes(channel: reference.channel, invitation: reference.id, keys: keys.bytes)
        var enrolment = SealingSuite.formatAndSuite + reference.channel + reference.id + reference.tag
        enrolment += keys.bytes
        enrolment += SealingSuite.authenticationCode(for: proven, secret: reference.secret)
        enrolment += try invitation.host.wrap(
            paddedName,
            info: Purpose.deviceName.label,
            aad: reference.channel + keys.kid
        )
        return try signed(enrolment, for: .enrolment)
    }

    /// What a device proves that it has the secret with.
    private static func provenBytes(channel: Data, invitation: Data, keys: Data) -> Data {
        Purpose.enrolmentProof.label + [0] + channel + invitation + keys
    }
}

// MARK: - The computer

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Checks what a device sent to enter a channel, in the order that the format gives.
    ///
    /// Forget the secret of the invitation before signing the certificate, so that it serves once.
    ///
    /// - Parameters:
    ///   - bytes: What the device sent.
    ///   - channel: The channel.
    ///   - now: The time, in milliseconds since 1970.
    ///   - invitations: The invitations that this computer made, by their identifiers.
    /// - Returns: The device that enters, and its name.
    /// - Throws: The ``SealError`` of the first check that fails.
    public func checkEnrolment(
        _ bytes: Data,
        channel: Data,
        now: UInt64,
        invitations: [Data: PendingInvitation]
    ) throws -> Enrolment {
        var reader = ByteReader(bytes)
        try reader.readFormatAndSuite(ofObjectWith: ByteCount.enrolment)
        try require(try reader.read(ByteCount.identifier) == channel, .wrongChannel)

        let id = try reader.read(ByteCount.identifier)
        guard let invitation = invitations[id] else { throw SealError.unknownInvitation }
        try require(now < invitation.expires, .expired)
        guard let secret = invitation.secret else { throw SealError.used }

        // Only Wink Cloud needs the tag.
        _ = try reader.read(ByteCount.invitationTag)
        let signingKey = try reader.read(ByteCount.signingKey)
        let receivingKey = try reader.read(ByteCount.receivingKey)
        let proof = try reader.read(ByteCount.proof)
        let proven = Self.provenBytes(channel: channel, invitation: id, keys: signingKey + receivingKey)
        let hasTheSecret =
            secret.count == ByteCount.invitationSecret
            && SealingSuite.isValidAuthenticationCode(proof, for: proven, secret: secret)
        try require(hasTheSecret, .badProof)

        let device = try PublicKeys(signing: signingKey, receiving: receivingKey)
        try device.checkSignature(of: bytes, for: .enrolment)
        let name = try deviceLabel(reader.read(ByteCount.wrappedDeviceName), channel: channel, device: device.kid)
        return Enrolment(channel: channel, invitation: id, device: device, name: name)
    }

    /// Opens the name that a device gave itself, which is only to show it.
    ///
    /// - Parameters:
    ///   - bytes: The name, wrapped for this computer.
    ///   - channel: The channel that the device belongs to.
    ///   - device: The kid of the device.
    /// - Returns: The name.
    /// - Throws: ``SealError/badLabel`` when it cannot be read.
    public func deviceLabel(_ bytes: Data, channel: Data, device: Data) throws -> String {
        let hasItsSizes =
            bytes.count == ByteCount.wrappedDeviceName && channel.count == ByteCount.identifier
            && device.count == ByteCount.identifier
        guard hasItsSizes, let padded = try? unwrap(bytes, info: Purpose.deviceName.label, aad: channel + device) else {
            throw SealError.badLabel
        }

        let paddingByteCount = padded.reversed().prefix { $0 == 0 }.count
        let nameBytes = padded.dropLast(paddingByteCount)
        guard !nameBytes.contains(0), let name = String(data: nameBytes, encoding: .utf8) else { throw SealError.badLabel }
        return name
    }
}
