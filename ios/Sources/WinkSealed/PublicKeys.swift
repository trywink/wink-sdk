import Foundation

/// The public keys of a party, which is a device or the computer.
///
/// Both are checked when a value is created, so whoever holds one can use its keys
/// (docs/SEALED-FORMAT.md#checking-a-public-key).
@available(macOS 26, iOS 26, *)
public struct PublicKeys: Sendable, Equatable {
    /// The key that its signatures are checked with.
    public let signing: Data
    /// The key that others encrypt to.
    public let receiving: Data
    /// What the format calls it by: the first 16 bytes of the SHA-256 of ``signing``.
    public let kid: Data

    /// Creates the keys of a party.
    ///
    /// - Throws: ``SealError/badKey`` when either of them is not a key that Wink takes.
    public init(signing: Data, receiving: Data) throws {
        try require(Self.isUsable(signingKey: signing) && Self.isUsable(receivingKey: receiving), .badKey)
        self.signing = signing
        self.receiving = receiving
        kid = SealingSuite.digest(signing).prefix(ByteCount.identifier)
    }

    /// Both keys, as they go in a signed object.
    var bytes: Data { signing + receiving }
}

// MARK: - Checks

@available(macOS 26, iOS 26, *)
extension PublicKeys {
    private static func isUsable(signingKey: Data) -> Bool {
        guard signingKey.count == ByteCount.signingKey else { return false }

        let ed25519Key = signingKey.suffix(ByteCount.ed25519Key)
        guard let point = EdwardsPoint(canonical: ed25519Key) else { return false }
        return !point.isOfSmallOrder && point.isTorsionFree
    }

    private static func isUsable(receivingKey: Data) -> Bool {
        guard receivingKey.count == ByteCount.receivingKey else { return false }

        let mlkemKey = receivingKey.prefix(ByteCount.mlkemKey)
        let x25519Key = receivingKey.suffix(ByteCount.x25519Key)
        return hasReducedCoefficients(mlkemKey) && !isOfLowOrder(x25519Key: x25519Key)
    }

    /// The modulus check of FIPS 203 (section 7.2): every coefficient of an ML-KEM-768 key is below its modulus.
    private static func hasReducedCoefficients(_ mlkemKey: Data) -> Bool {
        let modulus = 3_329
        let coefficients = [UInt8](mlkemKey.dropLast(ByteCount.seed))

        // Every three bytes hold two coefficients of 12 bits.
        return stride(from: 0, to: coefficients.count, by: 3).allSatisfy { index in
            let middle = Int(coefficients[index + 1])
            let first = Int(coefficients[index]) | ((middle & 0x0f) << 8)
            let second = (middle >> 4) | (Int(coefficients[index + 2]) << 4)
            return first < modulus && second < modulus
        }
    }

    /// Whether an X25519 key is one of the few that give the same secret to anybody.
    static func isOfLowOrder(x25519Key: Data) -> Bool {
        lowOrderX25519Keys.contains(FieldElement(littleEndian: [UInt8](x25519Key)))
    }

    /// The X25519 keys of low order: 0, 1, p − 1 and the two of order 8.
    private static let lowOrderX25519Keys: [FieldElement] = [
        .zero,
        .one,
        .zero - .one,
        FieldElement(littleEndian: [
            0xe0, 0xeb, 0x7a, 0x7c, 0x3b, 0x41, 0xb8, 0xae, 0x16, 0x56, 0xe3, 0xfa, 0xf1, 0x9f, 0xc4, 0x6a,
            0xda, 0x09, 0x8d, 0xeb, 0x9c, 0x32, 0xb1, 0xfd, 0x86, 0x62, 0x05, 0x16, 0x5f, 0x49, 0xb8, 0x00,
        ]),
        FieldElement(littleEndian: [
            0x5f, 0x9c, 0x95, 0xbc, 0xa3, 0x50, 0x8c, 0x24, 0xb1, 0xd0, 0xb1, 0x55, 0x9c, 0x83, 0xef, 0x5b,
            0x04, 0x44, 0x5c, 0xc4, 0x58, 0x1c, 0x8e, 0x86, 0xd8, 0x22, 0x4e, 0xdd, 0xd0, 0x9f, 0x11, 0x57,
        ]),
    ]
}
