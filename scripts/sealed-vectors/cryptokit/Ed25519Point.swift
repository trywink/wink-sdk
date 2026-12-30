// Points of Ed25519, computed as TweetNaCl does (public domain): only to check keys, which CryptoKit does not do.

/// An element of the field of 2²⁵⁵ − 19, in 16 limbs of 16 bits.
struct FieldElement {
    static let zero = FieldElement([])
    static let one = FieldElement([1])
    /// The constant `d` of the curve.
    static let d = FieldElement([
        0x78a3, 0x1359, 0x4dca, 0x75eb, 0xd8ab, 0x4141, 0x0a4d, 0x0070, 0xe898, 0x7779, 0x4079, 0x8cc7, 0xfe73, 0x2b6f, 0x6cee, 0x5203,
    ])
    static let twiceD = FieldElement([
        0xf159, 0x26b2, 0x9b94, 0xebd6, 0xb156, 0x8283, 0x149a, 0x00e0, 0xd130, 0xeef3, 0x80f2, 0x198e, 0xfce7, 0x56df, 0xd9dc, 0x2406,
    ])
    static let squareRootOfMinusOne = FieldElement([
        0xa0b0, 0x4a0e, 0x1b27, 0xc4ee, 0xe478, 0xad2f, 0x1806, 0x2f43, 0xd7a7, 0x3dfb, 0x0099, 0x2b4d, 0xdf0b, 0x4fc1, 0x2480, 0x2b83,
    ])

    var limbs: [Int64]

    /// Takes the lowest limbs; the rest are zero.
    init(_ lowest: [Int64]) {
        limbs = lowest + [Int64](repeating: 0, count: 16 - lowest.count)
    }

    /// Reads 32 bytes, the lowest first, without the highest bit.
    init(bytes: [UInt8]) {
        limbs = (0..<16).map { Int64(bytes[2 * $0]) + (Int64(bytes[2 * $0 + 1]) << 8) }
        limbs[15] &= 0x7fff
    }

    /// The 32 bytes of its reduced value, the lowest first.
    var bytes: [UInt8] {
        var value = self
        for _ in 0..<3 { value.carry() }
        for _ in 0..<2 {
            var reduced = FieldElement.zero
            reduced.limbs[0] = value.limbs[0] - 0xffed
            for index in 1..<16 {
                let highest: Int64 = index == 15 ? 0x7fff : 0xffff
                let borrow = (reduced.limbs[index - 1] >> 16) & 1
                reduced.limbs[index] = value.limbs[index] - highest - borrow
                reduced.limbs[index - 1] &= 0xffff
            }
            let isNegative = (reduced.limbs[15] >> 16) & 1 == 1
            if !isNegative { value = reduced }
        }
        return value.limbs.flatMap { [UInt8($0 & 0xff), UInt8(($0 >> 8) & 0xff)] }
    }

    var isOdd: Bool { bytes[0] & 1 == 1 }

    var squared: FieldElement { self * self }

    /// Its inverse: itself to the power of p − 2.
    var inverse: FieldElement { raised(from: 253, skipping: [2, 4]) }

    /// Itself to the power of (p − 5) / 8, on the way to a square root.
    var raisedForRoot: FieldElement { raised(from: 250, skipping: [1]) }

    static func + (left: FieldElement, right: FieldElement) -> FieldElement {
        FieldElement(zip(left.limbs, right.limbs).map(+))
    }

    static func - (left: FieldElement, right: FieldElement) -> FieldElement {
        FieldElement(zip(left.limbs, right.limbs).map(-))
    }

    static func * (left: FieldElement, right: FieldElement) -> FieldElement {
        var product = [Int64](repeating: 0, count: 31)
        for (row, first) in left.limbs.enumerated() {
            for (column, second) in right.limbs.enumerated() { product[row + column] += first * second }
        }
        for index in 0..<15 { product[index] += 38 * product[index + 16] }
        var result = FieldElement(Array(product[0..<16]))
        result.carry()
        result.carry()
        return result
    }

    static func == (left: FieldElement, right: FieldElement) -> Bool { left.bytes == right.bytes }

    private func raised(from highest: Int, skipping skipped: Set<Int>) -> FieldElement {
        var result = self
        for step in stride(from: highest, through: 0, by: -1) {
            result = result.squared
            if !skipped.contains(step) { result = result * self }
        }
        return result
    }

    private mutating func carry() {
        for index in 0..<16 {
            limbs[index] += 1 << 16
            let carried = limbs[index] >> 16
            if index < 15 { limbs[index + 1] += carried - 1 } else { limbs[0] += 38 * (carried - 1) }
            limbs[index] -= carried << 16
        }
    }
}

/// A point of the curve, in extended coordinates.
struct Ed25519Point {
    static let identity = Ed25519Point(x: .zero, y: .one, z: .one, t: .zero)

    let x: FieldElement
    let y: FieldElement
    let z: FieldElement
    let t: FieldElement

    /// The 32 bytes that a key has of a point.
    var bytes: [UInt8] {
        let scale = z.inverse
        var bytes = (y * scale).bytes
        if (x * scale).isOdd { bytes[31] ^= 0x80 }
        return bytes
    }

    static func + (left: Ed25519Point, right: Ed25519Point) -> Ed25519Point {
        let a = (left.y - left.x) * (right.y - right.x)
        let b = (left.x + left.y) * (right.x + right.y)
        let c = left.t * right.t * .twiceD
        let half = left.z * right.z
        let d = half + half
        let (e, f, g, h) = (b - a, d - c, d + c, b + a)
        return Ed25519Point(x: e * f, y: h * g, z: g * f, t: e * h)
    }

    /// Multiplies by a number of 32 bytes, the lowest first.
    func multiplied(by scalar: [UInt8]) -> Ed25519Point {
        var result = Ed25519Point.identity
        for bit in stride(from: 255, through: 0, by: -1) {
            result = result + result
            if (scalar[bit / 8] >> UInt8(bit & 7)) & 1 == 1 { result = result + self }
        }
        return result
    }
}

extension Ed25519Point {
    /// Reads the negative of a key's point, which has the same order.
    ///
    /// Nil when no point has that y.
    init?(negativeOf key: [UInt8]) {
        let y = FieldElement(bytes: key)
        let numerator = y.squared - .one
        let denominator = .one + y.squared * .d
        let squared = denominator.squared
        let sixth = squared.squared * squared
        let root = (sixth * numerator * denominator).raisedForRoot
        var x = root * numerator * denominator * denominator * denominator
        if !(x.squared * denominator == numerator) { x = x * .squareRootOfMinusOne }
        guard x.squared * denominator == numerator else { return nil }
        let isNegative = key[31] >> 7 == 1
        if x.isOdd == isNegative { x = .zero - x }
        self.init(x: x, y: y, z: .one, t: x * y)
    }
}
