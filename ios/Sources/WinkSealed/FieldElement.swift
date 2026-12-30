/// A number modulo p = 2²⁵⁵ − 19, the field of Curve25519.
///
/// It is only for the checks of public keys, so nothing here needs to take the same time for every value.
struct FieldElement {
    /// Its 16 digits of 16 bits, the least significant first.
    ///
    /// Between one operation and the next a digit may be negative or take more than 16 bits.
    private var digits: [Int64]

    static let zero = FieldElement(digits: [Int64](repeating: 0, count: 16))
    static let one = FieldElement(digits: [1] + [Int64](repeating: 0, count: 15))

    init(digits: [Int64]) {
        self.digits = digits
    }

    /// Reads 32 bytes, the least significant first, without their top bit.
    init(littleEndian bytes: [UInt8]) {
        digits = (0..<16).map { Int64(bytes[2 * $0]) | (Int64(bytes[2 * $0 + 1]) << 8) }
        digits[15] &= 0x7fff
    }
}

// MARK: - Value

extension FieldElement: Equatable {
    /// The number that it is, below p, in 32 bytes, the least significant first.
    var littleEndian: [UInt8] {
        var number = self
        for _ in 0..<3 { number.carry() }
        // It is below 2²⁵⁶ now, so p fits in it twice at most.
        for _ in 0..<2 { number.subtractModulusIfItFits() }
        return number.digits.flatMap { [UInt8(truncatingIfNeeded: $0), UInt8(truncatingIfNeeded: $0 >> 8)] }
    }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.littleEndian == rhs.littleEndian }

    /// Takes every digit to 16 bits, and what is over 2²⁵⁶ back to the first digit, where it counts 38 times.
    private mutating func carry() {
        for index in digits.indices {
            let excess = digits[index] >> 16
            digits[index] -= excess << 16
            if index < 15 {
                digits[index + 1] += excess
            } else {
                digits[0] += 38 * excess
            }
        }
    }

    private mutating func subtractModulusIfItFits() {
        let modulus: [Int64] = [0xffed] + [Int64](repeating: 0xffff, count: 14) + [0x7fff]
        var difference = digits
        var borrow: Int64 = 0
        for index in digits.indices {
            let digit = digits[index] - modulus[index] - borrow
            borrow = digit < 0 ? 1 : 0
            difference[index] = digit + (borrow << 16)
        }
        if borrow == 0 { digits = difference }
    }
}

// MARK: - Arithmetic

extension FieldElement {
    static func + (lhs: Self, rhs: Self) -> Self { Self(digits: zip(lhs.digits, rhs.digits).map(+)) }

    static func - (lhs: Self, rhs: Self) -> Self { Self(digits: zip(lhs.digits, rhs.digits).map(-)) }

    static func * (lhs: Self, rhs: Self) -> Self {
        var product = [Int64](repeating: 0, count: 31)
        for left in 0..<16 {
            for right in 0..<16 { product[left + right] += lhs.digits[left] * rhs.digits[right] }
        }
        // 2²⁵⁶ is 38 modulo p.
        for index in 0..<15 { product[index] += 38 * product[index + 16] }

        var result = Self(digits: Array(product.prefix(16)))
        result.carry()
        result.carry()
        return result
    }

    /// Raises it to (p − 5) / 8, which is 2²⁵² − 3: the step that a square root needs.
    func raisedForSquareRoot() -> Self {
        var power = self
        for bit in stride(from: 250, through: 0, by: -1) {
            power = power * power
            let isBitSet = bit != 1
            if isBitSet { power = power * self }
        }
        return power
    }
}
