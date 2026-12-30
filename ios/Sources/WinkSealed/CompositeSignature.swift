import Foundation

#if os(Linux)
import Crypto
#else
import CryptoKit
#endif

/// The signature of suite 1: ML-DSA-65 and Ed25519 over the same message (docs/SEALED-FORMAT.md#signatures).
///
/// It is valid only if both halves are.
enum CompositeSignature {
    /// The name of the algorithm, which goes in the message and is the context of the ML-DSA-65 half.
    static let algorithm = Data("COMPSIG-MLDSA65-Ed25519-SHA512".utf8)

    private static let prefix = Data("CompositeAlgorithmSignatures2025".utf8)

    /// Returns the message that both halves sign, or nil when `label` is over 255 bytes, which it cannot hold.
    static func message(for bytes: Data, label: Data) -> Data? {
        guard let labelByteCount = UInt8(exactly: label.count) else { return nil }
        return prefix + algorithm + [labelByteCount] + label + Data(SHA512.hash(data: bytes))
    }
}

// MARK: - Signing

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Returns `bytes` followed by the signature of this party.
    func signed(_ bytes: Data, for purpose: Purpose) throws -> Data {
        guard let message = CompositeSignature.message(for: bytes, label: purpose.label) else { throw SealError.malformed }

        let mldsaSignature = try Self.mldsaKey(fromSeeds: seeds).signature(for: message, context: CompositeSignature.algorithm)
        let ed25519Signature = try Self.ed25519Key(fromSeeds: seeds).signature(for: message)
        return bytes + mldsaSignature + ed25519Signature
    }
}

// MARK: - Checking

@available(macOS 26, iOS 26, *)
extension PublicKeys {
    /// Throws ``SealError/badSignature`` unless `object` ends with this party's signature of all that comes before.
    func checkSignature(of object: Data, for purpose: Purpose) throws {
        let isSigned = isValidSignature(
            object.suffix(ByteCount.signature),
            for: object.dropLast(ByteCount.signature),
            label: purpose.label
        )
        try require(isSigned, .badSignature)
    }

    /// Whether `signature` is this party's signature of `bytes`.
    ///
    /// What cannot be checked, such as a wrong length, is a signature that is not valid.
    func isValidSignature(_ signature: Data, for bytes: Data, label: Data) -> Bool {
        guard signature.count == ByteCount.signature,
            Self.hasReducedScalar(signature),
            let message = CompositeSignature.message(for: bytes, label: label),
            let mldsaKey = try? MLDSA65.PublicKey(rawRepresentation: signing.prefix(ByteCount.mldsaKey)),
            let ed25519Key = try? Curve25519.Signing.PublicKey(rawRepresentation: signing.suffix(ByteCount.ed25519Key))
        else {
            return false
        }

        let mldsaSignature = signature.prefix(ByteCount.mldsaSignature)
        let ed25519Signature = signature.suffix(ByteCount.ed25519Signature)
        return mldsaKey.isValidSignature(mldsaSignature, for: message, context: CompositeSignature.algorithm)
            && ed25519Key.isValidSignature(ed25519Signature, for: message)
    }

    /// Whether the scalar that a signature ends with, `S`, is below the order of the group.
    ///
    /// Not every library asks for it.
    private static func hasReducedScalar(_ signature: Data) -> Bool {
        let scalar = signature.suffix(32)
        return scalar.reversed().lexicographicallyPrecedes(EdwardsPoint.groupOrder.reversed())
    }
}
