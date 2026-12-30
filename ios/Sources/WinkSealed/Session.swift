import Foundation

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Signs the challenge that opens a session of a device with Wink Cloud (docs/SEALED-FORMAT.md#sessions).
    ///
    /// - Parameters:
    ///   - channel: The channel that this party belongs to.
    ///   - address: The address of Wink Cloud, as the app has it.
    ///   - challenge: The challenge.
    /// - Returns: The signed challenge, which Wink Cloud answers with a token.
    /// - Throws: ``SealError/wrongOrigin`` when `address` is not one that Wink uses.
    public func session(channel: Data, address: String, challenge: Data) throws -> Data {
        try signedChallenge(challenge, channel: channel, origin: RelayOrigin.canonical(address))
    }

    #if os(macOS) || os(Linux)
    /// Signs the challenge that opens a session of the computer, whose address comes from its own configuration.
    public func hostSession(channel: Data, address: String, challenge: Data) throws -> Data {
        try signedChallenge(challenge, channel: channel, origin: RelayOrigin.host(address))
    }
    #endif

    private static let challengeByteCounts = 16...255

    private func signedChallenge(_ challenge: Data, channel: Data, origin: String?) throws -> Data {
        guard let origin, let originByteCount = UInt8(exactly: origin.utf8.count) else { throw SealError.wrongOrigin }
        try require(channel.count == ByteCount.identifier && Self.challengeByteCounts.contains(challenge.count))

        var session = SealingSuite.formatAndSuite + channel + keys.kid
        session += [originByteCount] + Data(origin.utf8)
        session += [UInt8(challenge.count)] + challenge
        return try signed(session, for: .session)
    }
}
