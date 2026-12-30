import Foundation

/// A point of the curve of Ed25519, in extended coordinates: x is X/Z, y is Y/Z and xy is T/Z.
///
/// Libraries differ on which public keys they refuse, so Wink checks them itself before it calls one
/// (docs/SEALED-FORMAT.md#checking-a-public-key).
struct EdwardsPoint {
    private let x: FieldElement
    private let y: FieldElement
    private let z: FieldElement
    private let t: FieldElement

    /// The point that changes no other when it is added to it.
    private static let neutral = EdwardsPoint(x: .zero, y: .one, z: .one, t: .zero)

    /// How many points the group of Ed25519 has: 2²⁵² + 27742317777372353535851937790883648493, the least significant byte first.
    static let groupOrder: [UInt8] = [
        0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58, 0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10,
    ]
}

// MARK: - Checks

extension EdwardsPoint {
    /// Whether eight times it is the neutral point, which is true of eight points only.
    var isOfSmallOrder: Bool {
        let double = self + self
        let quadruple = double + double
        return (quadruple + quadruple).isNeutral
    }

    /// Whether it is in the group of prime order that Ed25519 uses.
    var isTorsionFree: Bool {
        var product = Self.neutral
        for bit in stride(from: 255, through: 0, by: -1) {
            product = product + product
            let isBitSet = (Self.groupOrder[bit / 8] >> (bit % 8)) & 1 == 1
            if isBitSet { product = product + self }
        }
        return product.isNeutral
    }

    private var isNeutral: Bool { x == .zero && y == z }
}

// MARK: - Reading

extension EdwardsPoint {
    /// Reads a point in canonical form, or returns nil when it is in another or there is no such point.
    ///
    /// The bytes are its y, the least significant first, and the top bit is the sign of its x. That sign is not kept, because a
    /// point and its opposite pass the same checks.
    init?(canonical bytes: Data) {
        var yBytes = [UInt8](bytes)
        guard yBytes.count == ByteCount.ed25519Key else { return nil }
        let isNegative = yBytes[31] & 0x80 != 0
        yBytes[31] &= 0x7f

        let y = FieldElement(littleEndian: yBytes)
        guard y.littleEndian == yBytes, let x = Self.x(for: y) else { return nil }

        let isNegativeZero = x == .zero && isNegative
        guard !isNegativeZero else { return nil }
        self.init(x: x, y: y, z: .one, t: x * y)
    }

    /// Returns one of the two x that a y has on the curve, or nil when it has none.
    ///
    /// It is the square root of (y² − 1) / (dy² + 1), as RFC 8032 (section 5.1.3) finds it.
    private static func x(for y: FieldElement) -> FieldElement? {
        let ySquared = y * y
        let numerator = ySquared - .one
        let denominator = d * ySquared + .one

        let denominatorCubed = denominator * denominator * denominator
        let denominatorToTheSeventh = denominatorCubed * denominatorCubed * denominator
        let power = (numerator * denominatorToTheSeventh).raisedForSquareRoot()
        let candidate = numerator * denominatorCubed * power

        return [candidate, candidate * squareRootOfMinusOne].first { denominator * $0 * $0 == numerator }
    }
}

// MARK: - Arithmetic

extension EdwardsPoint {
    /// Adds two points, which may be the same one, with the formulas of RFC 8032 (section 5.1.4).
    static func + (lhs: Self, rhs: Self) -> Self {
        let a = (lhs.y - lhs.x) * (rhs.y - rhs.x)
        let b = (lhs.y + lhs.x) * (rhs.y + rhs.x)
        let c = lhs.t * twoD * rhs.t
        let zProduct = lhs.z * rhs.z
        let d = zProduct + zProduct

        let e = b - a
        let f = d - c
        let g = d + c
        let h = b + a
        return Self(x: e * f, y: g * h, z: f * g, t: e * h)
    }

    /// The constant of the curve, −121665 / 121666.
    private static let d = FieldElement(digits: [
        0x78a3, 0x1359, 0x4dca, 0x75eb, 0xd8ab, 0x4141, 0x0a4d, 0x0070,
        0xe898, 0x7779, 0x4079, 0x8cc7, 0xfe73, 0x2b6f, 0x6cee, 0x5203,
    ])

    private static let twoD = d + d

    private static let squareRootOfMinusOne = FieldElement(digits: [
        0xa0b0, 0x4a0e, 0x1b27, 0xc4ee, 0xe478, 0xad2f, 0x1806, 0x2f43,
        0xd7a7, 0x3dfb, 0x0099, 0x2b4d, 0xdf0b, 0x4fc1, 0x2480, 0x2b83,
    ])
}
