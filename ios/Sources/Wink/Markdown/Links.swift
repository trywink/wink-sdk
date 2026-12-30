import Foundation

/// Finds the addresses in a text that open from it.
///
/// Only those of http and https do. What closes the sentence around an address is not of it. `ui/links.json` has the cases, for every SDK.
enum Links {
    struct Link {
        /// Where it is in the text, in UTF-16.
        let range: NSRange
        let url: URL
    }

    static func found(in text: String) -> [Link] {
        guard let address else { return [] }
        let whole = NSRange(location: 0, length: text.utf16.count)
        return address.matches(in: text, range: whole).compactMap { link(in: text, at: $0.range) }
    }

    /// Whether an address is a whole one of http or https.
    static func opens(_ text: String) -> Bool {
        let whole = NSRange(location: 0, length: text.utf16.count)
        return address?.firstMatch(in: text, range: whole)?.range == whole && url(text) != nil
    }

    private static func url(_ address: String) -> URL? {
        URL(string: address).flatMap { $0.host()?.isEmpty == false ? $0 : nil }
    }

    /// The pattern does not change, so it is always there.
    private static let address = try? NSRegularExpression(
        pattern: "(?<![A-Za-z0-9_])[Hh][Tt][Tt][Pp][Ss]?://[^\\s\\x0B\\uFEFF<>\"`]+"
    )

    private static func link(in text: String, at match: NSRange) -> Link? {
        guard let range = Range(match, in: text) else { return nil }
        let found = text[range].utf16
        let length = addressLength(in: Array(found))
        guard let written = String(found.prefix(length)), let url = url(written) else { return nil }
        return Link(range: NSRange(location: match.location, length: length), url: url)
    }
}

// MARK: - Where an address ends

extension Links {
    private struct Bracket {
        let open: UInt16
        let close: UInt16

        init(_ open: Unicode.Scalar, _ close: Unicode.Scalar) {
            self.open = UInt16(open.value)
            self.close = UInt16(close.value)
        }
    }

    private static let punctuation = Set(".,;:!?'’”»*_".utf16)
    private static let brackets = [Bracket("(", ")"), Bracket("[", "]"), Bracket("{", "}")]

    /// Returns how much of what was found is the address: not the full stop after it, nor a bracket that it does not open.
    private static func addressLength(in found: [UInt16]) -> Int {
        var end = endWithoutPunctuation(found[...])
        for bracket in brackets {
            let address = found[..<end]
            var unopened = address.count { $0 == bracket.close } - address.count { $0 == bracket.open }
            while unopened > 0, end > 0, found[end - 1] == bracket.close {
                end = endWithoutPunctuation(found[..<(end - 1)])
                unopened -= 1
            }
        }
        return end
    }

    private static func endWithoutPunctuation(_ found: ArraySlice<UInt16>) -> Int {
        let last = found.lastIndex { !punctuation.contains($0) }
        return last.map { $0 + 1 } ?? 0
    }
}
