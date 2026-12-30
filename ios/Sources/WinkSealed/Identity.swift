import Foundation

#if os(Linux)
import Crypto
#else
import CryptoKit
#endif

/// The private keys of a party, which is a device or the computer.
@available(macOS 26, iOS 26, *)
public struct Identity: Sendable {
    /// Its public keys, for the others.
    public let keys: PublicKeys
    /// The seeds that its private keys are made from, one after the other: ML-DSA-65, Ed25519 and X-Wing.
    ///
    /// Keep them in protected storage only.
    public let seeds: Data

    /// Makes a new party.
    public init() throws {
        try self.init(seeds: SealingSuite.randomBytes(3 * ByteCount.seed))
    }

    /// Restores a party from its ``seeds``.
    ///
    /// - Throws: ``SealError/badKey`` when there are not three of them.
    public init(seeds: Data) throws {
        try require(seeds.count == 3 * ByteCount.seed, .badKey)
        self.seeds = seeds

        let mldsaKey = try Self.mldsaKey(fromSeeds: seeds)
        let ed25519Key = try Self.ed25519Key(fromSeeds: seeds)
        let xwingKey = try Self.xwingKey(fromSeeds: seeds)
        keys = try PublicKeys(
            signing: mldsaKey.publicKey.rawRepresentation + ed25519Key.publicKey.rawRepresentation,
            receiving: xwingKey.publicKey.rawRepresentation
        )
    }
}

// MARK: - Private keys

@available(macOS 26, iOS 26, *)
extension Identity {
    static func mldsaKey(fromSeeds seeds: Data) throws -> MLDSA65.PrivateKey {
        try MLDSA65.PrivateKey(seedRepresentation: seeds.prefix(ByteCount.seed), publicKey: nil)
    }

    static func ed25519Key(fromSeeds seeds: Data) throws -> Curve25519.Signing.PrivateKey {
        try Curve25519.Signing.PrivateKey(rawRepresentation: seeds.dropFirst(ByteCount.seed).prefix(ByteCount.seed))
    }

    static func xwingKey(fromSeeds seeds: Data) throws -> XWingMLKEM768X25519.PrivateKey {
        try XWingMLKEM768X25519.PrivateKey(seedRepresentation: seeds.suffix(ByteCount.seed), publicKey: nil)
    }
}
