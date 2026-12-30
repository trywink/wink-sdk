import Foundation

/// The documents that Wink and the computer exchange, and what all of them share.
///
/// There are four: ``Instruction``, ``Receipt``, ``ThreadEntry`` and ``Presence``. docs/PROTOCOL.md says what each field means.
/// A reader ignores the fields that it does not know.
public enum WinkProtocol {
    /// The version of the documents, which every instruction carries.
    public static let version = "wink/1"
}

// MARK: - JSON

extension WinkProtocol {
    /// Returns an encoder that writes a document as the protocol does: dates in ISO 8601 and sorted keys, easy to read.
    public static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return encoder
    }

    /// Returns a decoder that reads dates in ISO 8601, with or without fractions of a second.
    public static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            guard let date = parseDate(text) else {
                throw DecodingError.dataCorrupted(
                    .init(codingPath: decoder.codingPath, debugDescription: "Not an ISO 8601 date: \(text)")
                )
            }
            return date
        }
        return decoder
    }

    /// Reads a date in ISO 8601, with or without fractions of a second.
    public static func parseDate(_ text: String) -> Date? {
        let wholeSeconds = ISO8601DateFormatter()
        if let date = wholeSeconds.date(from: text) { return date }

        let fractionalSeconds = ISO8601DateFormatter()
        fractionalSeconds.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return fractionalSeconds.date(from: text)
    }
}

// MARK: - Identifiers

extension WinkProtocol {
    /// Makes an identifier: `YYYYMMDDTHHMMSSZ-xxxx`, the time in UTC and four hexadecimal digits.
    ///
    /// Sorting identifiers sorts them by time.
    public static func makeID(at date: Date = Date()) -> String {
        let suffix = String(format: "%04x", UInt16.random(in: .min ... .max))
        return timeFormatter().string(from: date) + "-" + suffix
    }

    /// Returns the time that an identifier says, or nil when it is not one that ``makeID(at:)`` makes.
    public static func time(of id: String) -> Date? {
        guard hasIDForm(id), let time = id.split(separator: "-").first else { return nil }
        return timeFormatter().date(from: String(time))
    }

    /// Whether a text can be an identifier.
    ///
    /// Identifiers become folders, files and storage keys, so they only have letters, digits and hyphens.
    public static func isValidID(_ id: String) -> Bool {
        !id.isEmpty && id.count <= 64 && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
    }

    /// Whether a word has the form that ``makeID(at:)`` gives, which tells an identifier from any other word.
    public static func hasIDForm(_ word: String) -> Bool {
        word.wholeMatch(of: /[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}/) != nil
    }

    /// Whether a text can be the name of an attachment, which becomes a file on the computer.
    public static func isValidFileName(_ name: String) -> Bool {
        !name.isEmpty && name.count <= 128 && !name.hasPrefix(".")
            && name.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "-_. ".contains($0)) }
    }

    private static func timeFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        return formatter
    }
}
