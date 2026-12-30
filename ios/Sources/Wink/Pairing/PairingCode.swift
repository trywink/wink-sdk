import Foundation

/// The six digits that a computer shows to pair a device.
///
/// They are text, not a number: a code can begin with zeros.
struct PairingCode: Equatable, Sendable {
    static let length = 6
    /// How long after the last digit the code goes.
    static let pause = Duration.seconds(1)
    /// The longest text that is looked at, in bytes.
    private static let maximumByteCount = 64

    let digits: String

    init?(_ text: String) {
        guard let digits = Self.edit(text), digits.count == Self.length else { return nil }
        self.digits = digits
    }

    /// Returns the digits of what was typed or pasted, or nil when it cannot be a code.
    ///
    /// The digits can be those of any language, and the code can come in two halves. One that is too long is not cut. Neither is one in
    /// pairs, which is the number to compare.
    static func edit(_ text: String) -> String? {
        guard text.utf8.count <= maximumByteCount else { return nil }

        var digits = ""
        var isAfterSeparator = false
        for character in text.trimmingCharacters(in: .whitespacesAndNewlines) {
            let isSeparator = character.isWhitespace || character == "-" || character == "•"
            if isSeparator {
                isAfterSeparator = true
                continue
            }
            let isBadlySplit = isAfterSeparator && digits.count != length / 2
            guard !isBadlySplit, digits.count < length, let digit = digit(character) else { return nil }
            digits += String(digit)
            isAfterSeparator = false
        }
        return digits
    }

    private static func digit(_ character: Character) -> Int? {
        let scalars = character.unicodeScalars
        guard scalars.count == 1, scalars.first?.properties.numericType == .decimal else { return nil }
        return character.wholeNumberValue
    }
}
