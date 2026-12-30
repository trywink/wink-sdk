import CryptoKit
import Foundation
import WinkSealed

/// What each side of a pairing works out for itself, and never takes from Wink Cloud.
///
/// `docs/SEALED-FORMAT.md` describes it, in «The six digits».
@available(iOS 26, macOS 26, *)
struct PairingAgreement: Sendable {
    let origin: String
    let code: String
    let name: String
    let hostKey: P384.KeyAgreement.PublicKey
    let hostNonce: Data
    let deviceKey: P384.KeyAgreement.PublicKey
    let deviceNonce: Data

    /// What both sides said, as one hash.
    var transcript: Data {
        let parts = [
            Data(origin.utf8),
            Data(code.utf8),
            Data(name.utf8),
            hostKey.x963Representation,
            hostNonce,
            deviceKey.x963Representation,
            deviceNonce,
        ]
        let lengthPrefixed = parts.reduce(into: Data()) { all, part in
            all += [UInt8(part.count >> 8), UInt8(part.count & 0xFF)]
            all += part
        }
        return Self.hash(Label.transcript, lengthPrefixed)
    }
}

// MARK: - The keys

@available(iOS 26, macOS 26, *)
extension PairingAgreement {
    /// The sizes of what travels, in bytes.
    private enum ByteCount {
        static let publicKey = 97
        static let nonce = 32
        static let box = 12 + 83 + 16
        static let wrappingKey = 32
    }

    /// The words that keep a hash of one use from being taken for that of another.
    private enum Label {
        static let commitment = "Wink Link v3 commit"
        static let transcript = "Wink Link v3"
        static let number = "Wink Link v3 number"
        static let box = "Wink Link v3 box"
    }

    /// The first byte of a key that is not compressed.
    private static let uncompressedKeyMark: UInt8 = 4

    private static func hash(_ label: String, _ parts: Data...) -> Data {
        let all = parts.reduce(Data(label.utf8) + [0], +)
        return Data(SHA256.hash(data: all))
    }

    /// Returns what the computer promises before it shows its key, or nil when the sizes are not right.
    static func commitment(key: Data, nonce: Data) -> Data? {
        guard key.count == ByteCount.publicKey, nonce.count == ByteCount.nonce else { return nil }
        return hash(Label.commitment, key, nonce)
    }

    static func publicKey(_ data: Data) -> P384.KeyAgreement.PublicKey? {
        guard data.count == ByteCount.publicKey, data.first == uncompressedKeyMark else { return nil }
        return try? P384.KeyAgreement.PublicKey(x963Representation: data)
    }
}

// MARK: - The number

@available(iOS 26, macOS 26, *)
extension PairingAgreement {
    /// The number that both sides show: eight digits in four pairs, which cannot be taken for a code of six.
    var number: String {
        let digitCount = 8
        let limit: UInt64 = 100_000_000
        let value = Self.hash(Label.number, transcript).prefix(6).reduce(UInt64(0)) { $0 << 8 | UInt64($1) } % limit
        let written = String(value)
        let digits = Array(String(repeating: "0", count: digitCount - written.count) + written)
        let pairs = stride(from: 0, to: digitCount, by: 2).map { String(digits[$0...$0 + 1]) }
        return pairs.joined(separator: " ")
    }
}

// MARK: - The invitation

@available(iOS 26, macOS 26, *)
extension PairingAgreement {
    /// Opens the box in which the computer sends the invitation.
    ///
    /// - Parameters:
    ///   - box: The box.
    ///   - key: The private key of this device.
    /// - Returns: The invitation, as text.
    /// - Throws: `PairingExchange.Failure.malformed` when the box is not of this agreement.
    func reference(_ box: Data, with key: P384.KeyAgreement.PrivateKey) throws -> String {
        guard box.count == ByteCount.box else { throw PairingExchange.Failure.malformed }
        let wrappingKey = try key.sharedSecretFromKeyAgreement(with: hostKey).hkdfDerivedSymmetricKey(
            using: SHA256.self,
            salt: transcript,
            sharedInfo: Data(Label.box.utf8),
            outputByteCount: ByteCount.wrappingKey
        )
        guard let opened = try? AES.GCM.open(AES.GCM.SealedBox(combined: box), using: wrappingKey) else {
            throw PairingExchange.Failure.malformed
        }
        return try Reference(String(decoding: opened, as: UTF8.self)).text
    }
}
