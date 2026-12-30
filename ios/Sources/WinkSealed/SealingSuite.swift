import Foundation

#if os(Linux)
import Crypto
#else
import CryptoKit
#endif

/// The cryptography of suite 1 that needs nobody's keys (docs/SEALED-FORMAT.md#suite-1).
///
/// ``PublicKeys`` and ``Identity`` have the rest.
enum SealingSuite {
    /// How the bytes of a signed object are laid out.
    static let format: UInt8 = 1
    /// Which cryptography a signed object uses.
    static let identifier: UInt8 = 1
    /// What every signed object begins with.
    static let formatAndSuite = Data([format, identifier])

    static func digest(_ bytes: Data) -> Data { Data(SHA256.hash(data: bytes)) }

    static func randomBytes(_ count: Int) -> Data {
        SymmetricKey(size: .init(bitCount: count * 8)).withUnsafeBytes { Data($0) }
    }
}

// MARK: - Authentication codes

extension SealingSuite {
    static func authenticationCode(for bytes: Data, secret: Data) -> Data {
        Data(HMAC<SHA256>.authenticationCode(for: bytes, using: SymmetricKey(data: secret)))
    }

    static func isValidAuthenticationCode(_ code: Data, for bytes: Data, secret: Data) -> Bool {
        HMAC<SHA256>.isValidAuthenticationCode(code, authenticating: bytes, using: SymmetricKey(data: secret))
    }
}

// MARK: - Encryption with a content key

extension SealingSuite {
    /// Encrypts with AES-256-GCM, and puts the tag at the end.
    static func encrypt(_ plain: Data, key: Data, nonce: Data, authenticating header: Data = Data()) throws -> Data {
        let box = try AES.GCM.seal(plain, using: symmetricKey(key), nonce: AES.GCM.Nonce(data: nonce), authenticating: header)
        return box.ciphertext + box.tag
    }

    /// Decrypts what ``encrypt(_:key:nonce:authenticating:)`` made.
    static func decrypt(_ encrypted: Data, key: Data, nonce: Data, authenticating header: Data = Data()) throws -> Data {
        let key = try symmetricKey(key)
        try require(encrypted.count >= ByteCount.tag, .cannotOpen)
        let box = try AES.GCM.SealedBox(
            nonce: AES.GCM.Nonce(data: nonce),
            ciphertext: encrypted.dropLast(ByteCount.tag),
            tag: encrypted.suffix(ByteCount.tag)
        )
        return try AES.GCM.open(box, using: key, authenticating: header)
    }

    /// A shorter key would be taken without a word, and would mean a weaker cipher.
    private static func symmetricKey(_ key: Data) throws -> SymmetricKey {
        try require(key.count == ByteCount.contentKey, .badKey)
        return SymmetricKey(data: key)
    }
}
