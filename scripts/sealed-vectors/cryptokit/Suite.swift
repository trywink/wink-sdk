// The cryptography of docs/SEALED-FORMAT.md, by CryptoKit.
import CryptoKit
import Foundation

/// The composite signature of ML-DSA-65 and Ed25519.
enum CompositeSignature {
    static let length = mlDSALength + 64
    private static let mlDSALength = 3309
    private static let label = Data("COMPSIG-MLDSA65-Ed25519-SHA512".utf8)

    /// The bytes that both halves sign.
    ///
    /// Nil for a context that is too long: an error, never a trap (RFC 10073, section 3.3).
    private static func message(_ data: Data, context: Data) -> Data? {
        guard context.count <= 255 else { return nil }
        let digest = Data(SHA512.hash(data: data))
        return Data("CompositeAlgorithmSignatures2025".utf8) + label + [UInt8(context.count)] + context + digest
    }

    static func sign(_ data: Data, context: Data, mlDSA: MLDSA65.PrivateKey, ed25519: Curve25519.Signing.PrivateKey) throws -> Data {
        guard let message = message(data, context: context) else { throw Failure.contextTooLong }
        return try mlDSA.signature(for: message, context: label) + ed25519.signature(for: message)
    }

    /// CryptoKit alone: both halves, with no check of its own on the Ed25519 key.
    static func isValidForCryptoKit(_ signature: Data, of data: Data, context: Data, key: Data) -> Bool {
        guard key.count == KeyChecks.signingLength, signature.count == length, let message = message(data, context: context),
            let mlDSA = try? MLDSA65.PublicKey(rawRepresentation: key.prefix(KeyChecks.mlDSALength)),
            let ed25519 = try? Curve25519.Signing.PublicKey(rawRepresentation: key.suffix(32))
        else { return false }
        return mlDSA.isValidSignature(signature.prefix(mlDSALength), for: message, context: label)
            && ed25519.isValidSignature(signature.suffix(64), for: message)
    }

    /// What a Swift reader does beyond CryptoKit: it refuses an Ed25519 key that is not canonical or of small order.
    static func isValid(_ signature: Data, of data: Data, context: Data, key: Data) -> Bool {
        guard key.count == KeyChecks.signingLength, KeyChecks.problem(ofEd25519: key.suffix(32), checksTorsion: false) == nil else {
            return false
        }
        return isValidForCryptoKit(signature, of: data, context: context, key: key)
    }

    static func isValid(_ signature: Data, of data: Data, label: String, key: Data) -> Bool {
        isValid(signature, of: data, context: Data("wink/sealed/1 \(label)".utf8), key: key)
    }
}

/// A key wrapped for someone, with HPKE.
struct WrappedKey {
    static let encapsulatedLength = 1120
    static let ciphersuite = HPKE.Ciphersuite.XWingMLKEM768X25519_SHA256_AES_GCM_256

    let encapsulated: Data
    let ciphertext: Data

    init(encapsulated: Data, ciphertext: Data) {
        self.encapsulated = encapsulated
        self.ciphertext = ciphertext
    }

    /// Both parts together, as they travel.
    init(_ bytes: Data) {
        self.init(encapsulated: bytes.prefix(Self.encapsulatedLength), ciphertext: bytes.dropFirst(Self.encapsulatedLength))
    }

    /// Opens it, but not when its X25519 half is of low order.
    func open(seed: Data, info: Data, additionalData: Data) -> Data? {
        guard encapsulated.count == Self.encapsulatedLength, !KeyChecks.isLowOrder(x25519: encapsulated.suffix(32)) else { return nil }
        return openWithCryptoKit(seed: seed, info: info, additionalData: additionalData)
    }

    func openWithCryptoKit(seed: Data, info: Data, additionalData: Data) -> Data? {
        guard let key = try? XWingMLKEM768X25519.PrivateKey(seedRepresentation: seed, publicKey: nil),
            var recipient = try? HPKE.Recipient(
                privateKey: key,
                ciphersuite: Self.ciphersuite,
                info: info,
                encapsulatedKey: encapsulated
            )
        else { return nil }
        return try? recipient.open(ciphertext, authenticating: additionalData)
    }
}

/// Opens with AES-256-GCM what ends in its tag.
func openGCM(_ sealed: Data, key: Data, nonce: Data, additionalData: Data = Data()) -> Data? {
    guard let nonce = try? AES.GCM.Nonce(data: nonce),
        let box = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: sealed.dropLast(16), tag: sealed.suffix(16))
    else { return nil }
    return try? AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: additionalData)
}

func sha256(_ data: Data) -> Data { Data(SHA256.hash(data: data)) }

/// The name of a signing key: the first 16 bytes of its hash.
func kid(_ signingKey: Data) -> Data { sha256(signingKey).prefix(16) }
