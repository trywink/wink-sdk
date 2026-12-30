import Foundation
import WinkSealed

/// How Wink Cloud writes bytes in addresses and documents.
extension Data {
    /// These bytes in lowercase hexadecimal.
    var relayHex: String {
        map { String(format: "%02x", $0) }.joined()
    }

    /// Reads an identifier in hexadecimal: a channel's, a device's or a file's.
    init(relayHex: String) throws {
        let isIdentifier = relayHex.utf8.count == 2 * ByteCount.identifier && relayHex.allSatisfy { $0.isASCII && $0.isHexDigit }
        guard isIdentifier else { throw SealError.malformed }
        var bytes = Data()
        var digits = relayHex[...]
        while !digits.isEmpty {
            guard let byte = UInt8(digits.prefix(2), radix: 16) else { throw SealError.malformed }
            bytes.append(byte)
            digits = digits.dropFirst(2)
        }
        self = bytes
    }

    /// Reads bytes in base64url, with or without its padding.
    init(relay64: String) throws {
        var base64 = relay64.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.utf8.count % 4) % 4)
        guard let bytes = Data(base64Encoded: base64) else { throw SealError.malformed }
        self = bytes
    }
}
