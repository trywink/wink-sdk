import Foundation

#if os(Linux)
import Crypto
#else
import CryptoKit
#endif

// Encrypting to a key: HPKE with X-Wing, HKDF-SHA256 and AES-256-GCM (docs/SEALED-FORMAT.md#encrypting-to-a-key).

@available(macOS 26, iOS 26, *)
extension SealingSuite {
    fileprivate static var hpke: HPKE.Ciphersuite { .XWingMLKEM768X25519_SHA256_AES_GCM_256 }
}

@available(macOS 26, iOS 26, *)
extension PublicKeys {
    /// Encrypts something for this party alone, with a key that serves once and goes before it.
    ///
    /// - Parameters:
    ///   - plain: What only this party will read.
    ///   - info: What it is for: the label of a ``Purpose``.
    ///   - aad: What must be the same when it is opened.
    /// - Returns: The key that serves once, in its encapsulated form, and what was encrypted.
    /// - Throws: An error when this party's key cannot be used.
    func wrap(_ plain: Data, info: Data, aad: Data) throws -> Data {
        let recipientKey = try XWingMLKEM768X25519.PublicKey(rawRepresentation: receiving)
        var sender = try HPKE.Sender(recipientKey: recipientKey, ciphersuite: SealingSuite.hpke, info: info)
        let encrypted = try sender.seal(plain, authenticating: aad)
        return sender.encapsulatedKey + encrypted
    }
}

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Opens what ``PublicKeys/wrap(_:info:aad:)`` made for this party, with the same `info` and `aad`.
    func unwrap(_ wrapped: Data, info: Data, aad: Data) throws -> Data {
        try require(wrapped.count >= ByteCount.encapsulatedKey + ByteCount.tag, .cannotOpen)
        let encapsulatedKey = wrapped.prefix(ByteCount.encapsulatedKey)
        let encrypted = wrapped.dropFirst(ByteCount.encapsulatedKey)
        // X-Wing itself takes these keys, which give everybody the same secret.
        try require(!PublicKeys.isOfLowOrder(x25519Key: encapsulatedKey.suffix(ByteCount.x25519Key)), .cannotOpen)

        var recipient = try HPKE.Recipient(
            privateKey: Self.xwingKey(fromSeeds: seeds),
            ciphersuite: SealingSuite.hpke,
            info: info,
            encapsulatedKey: encapsulatedKey
        )
        return try recipient.open(encrypted, authenticating: aad)
    }
}
