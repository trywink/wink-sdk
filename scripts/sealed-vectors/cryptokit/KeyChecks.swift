// What docs/SEALED-FORMAT.md asks of a public key, checked here because CryptoKit does not say it.
import Foundation

/// Why a key is refused.
enum KeyProblem: String {
    case length
    case notCanonical = "not canonical"
    case smallOrder = "small order"
    case hasTorsion = "not torsion-free"
    case modulus = "ml-kem modulus"
    case lowOrder = "x25519 low order"
}

enum KeyChecks {
    static let mlDSALength = 1952
    static let mlKEMLength = 1184
    static let signingLength = mlDSALength + 32
    static let receivingLength = mlKEMLength + 32

    private static let one: [UInt8] = [1] + zeros(31)
    private static let eight: [UInt8] = [8] + zeros(31)
    /// The prime of the field, one less and one more.
    private static let prime: [UInt8] = [0xed] + ones(30) + [0x7f]
    private static let primeMinusOne: [UInt8] = [0xec] + ones(30) + [0x7f]
    private static let primePlusOne: [UInt8] = [0xee] + ones(30) + [0x7f]
    /// The order of the group that the keys are in.
    private static let groupOrder: [UInt8] =
        [0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14] + zeros(15) + [0x10]

    /// X25519's points of low order, by `u` without its highest bit.
    ///
    /// They are 0, 1, p − 1, the two of order 8, and p and p + 1 (0 and 1 not reduced).
    private static let x25519LowOrder: [[UInt8]] = [
        zeros(32),
        one,
        primeMinusOne,
        [UInt8](Data(hex: "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800")),
        [UInt8](Data(hex: "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157")),
        prime,
        primePlusOne,
    ]

    static func problem(ofSigning key: Data) -> KeyProblem? {
        key.count == signingLength ? problem(ofEd25519: key.suffix(32)) : .length
    }

    static func problem(ofReceiving key: Data) -> KeyProblem? {
        guard key.count == receivingLength else { return .length }
        guard isReduced(mlKEM: key.prefix(mlKEMLength)) else { return .modulus }
        return isLowOrder(x25519: key.suffix(32)) ? .lowOrder : nil
    }

    /// Canonical (y < p, and not x = 0 with the sign bit set) and not of small order.
    ///
    /// `checksTorsion`: also free of torsion, which is asked of a key when it enters a channel.
    static func problem(ofEd25519 key: Data, checksTorsion: Bool = true) -> KeyProblem? {
        let bytes = [UInt8](key)
        let y = withoutHighestBit(bytes)
        guard bytes.count == 32, isBelowPrime(y) else { return .notCanonical }
        let isXZero = y == one || y == primeMinusOne
        let hasSign = bytes[31] & 0x80 != 0
        guard !(hasSign && isXZero), let point = Ed25519Point(negativeOf: bytes) else { return .notCanonical }
        if point.multiplied(by: eight).bytes == one { return .smallOrder }
        if checksTorsion && point.multiplied(by: groupOrder).bytes != one { return .hasTorsion }
        return nil
    }

    static func isLowOrder(x25519 key: Data) -> Bool {
        x25519LowOrder.contains(withoutHighestBit([UInt8](key)))
    }

    /// Whether every coefficient of 12 bits is below ML-KEM's modulus.
    private static func isReduced(mlKEM key: Data) -> Bool {
        let bytes = [UInt8](key).map(Int.init)
        return stride(from: 0, to: 1152, by: 3).allSatisfy { start in
            let first = bytes[start] | (bytes[start + 1] & 0x0f) << 8
            let second = bytes[start + 1] >> 4 | bytes[start + 2] << 4
            return first < 3329 && second < 3329
        }
    }

    private static func isBelowPrime(_ bytes: [UInt8]) -> Bool {
        for (byte, limit) in zip(bytes, prime).reversed() where byte != limit { return byte < limit }
        return false
    }

    private static func withoutHighestBit(_ bytes: [UInt8]) -> [UInt8] {
        guard let last = bytes.last else { return bytes }
        return bytes.dropLast() + [last & 0x7f]
    }

    private static func zeros(_ count: Int) -> [UInt8] { [UInt8](repeating: 0, count: count) }
    private static func ones(_ count: Int) -> [UInt8] { [UInt8](repeating: 0xff, count: count) }
}
