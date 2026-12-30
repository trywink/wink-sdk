import Foundation

@testable import WinkSealed

// What Wink Cloud checks of the objects that it is sent. The SDK and the computer only make them.

@available(macOS 26, iOS 26, *)
extension PublicKeys {
    /// Returns the keys of the computer that asks for a channel.
    static func ofChannelRequest(_ bytes: Data) throws -> PublicKeys {
        var reader = ByteReader(bytes)
        try reader.readFormatAndSuite(ofObjectWith: ByteCount.channelRequest)
        let keys = try reader.readPublicKeys()
        try keys.checkSignature(of: bytes, for: .channelRequest)
        return keys
    }

    /// Returns the keys of the device that asks to enter `channel`.
    static func ofEnrolment(_ bytes: Data, channel: Data) throws -> PublicKeys {
        var reader = ByteReader(bytes)
        try reader.readFormatAndSuite(ofObjectWith: ByteCount.enrolment)
        try require(try reader.read(ByteCount.identifier) == channel, .wrongChannel)
        _ = try reader.read(ByteCount.identifier + ByteCount.invitationTag)
        let keys = try reader.readPublicKeys()
        try keys.checkSignature(of: bytes, for: .enrolment)
        return keys
    }

    /// Checks an invitation to `channel` that this computer made.
    func checkInvitation(_ bytes: Data, channel: Data) throws {
        var reader = ByteReader(bytes)
        try reader.readFormatAndSuite(ofObjectWith: ByteCount.invitation)
        try require(try reader.read(2) == Data([1, 1]))
        try require(try reader.read(ByteCount.identifier) == channel, .wrongChannel)
        _ = try reader.read(ByteCount.identifier + MemoryLayout<UInt64>.size + ByteCount.digest)
        let keys = try reader.read(ByteCount.signingKey + ByteCount.receivingKey)
        try require(keys == self.bytes, .wrongKeys)
        try checkSignature(of: bytes, for: .invitation)
    }

    /// Checks the challenge that this party signed to open a session in `channel`.
    func checkSession(_ bytes: Data, channel: Data, origins: Set<String>, challenge: Data) throws {
        var reader = ByteReader(bytes)
        try reader.readFormatAndSuite()
        let signedChannel = try reader.read(ByteCount.identifier)
        let kid = try reader.read(ByteCount.identifier)
        let origin = try reader.readMeasured()
        let signedChallenge = try reader.readMeasured()
        try require(!origin.isEmpty && signedChallenge.count >= 16 && reader.remaining.count == ByteCount.signature)

        try require(signedChannel == channel, .wrongChannel)
        try require(String(data: origin, encoding: .ascii).map(origins.contains) ?? false, .wrongOrigin)
        try require(signedChallenge == challenge, .badChallenge)
        try require(kid == self.kid, .wrongKeys)
        try checkSignature(of: bytes, for: .session)
    }
}

extension ByteReader {
    @available(macOS 26, iOS 26, *)
    fileprivate mutating func readPublicKeys() throws -> PublicKeys {
        try PublicKeys(signing: read(ByteCount.signingKey), receiving: read(ByteCount.receivingKey))
    }

    /// Reads a byte with a length, and that many bytes.
    fileprivate mutating func readMeasured() throws -> Data { try read(Int(readInteger(UInt8.self))) }
}
