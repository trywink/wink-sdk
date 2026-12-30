import Foundation

/// Base32 as RFC 4648 has it, in upper case and without padding.
enum Base32 {
    private static let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".utf8)
    private static let bitsPerCharacter = 5
    private static let bitsPerByte = 8

    static func encode(_ bytes: Data) -> String {
        var characters: [UInt8] = []
        var buffer: UInt16 = 0
        var bufferedBits = 0
        for byte in bytes {
            buffer = (buffer << bitsPerByte) | UInt16(byte)
            bufferedBits += bitsPerByte
            while bufferedBits >= bitsPerCharacter {
                bufferedBits -= bitsPerCharacter
                characters.append(alphabet[Int((buffer >> bufferedBits) & 31)])
            }
        }
        if bufferedBits > 0 {
            characters.append(alphabet[Int((buffer << (bitsPerCharacter - bufferedBits)) & 31)])
        }
        return String(decoding: characters, as: UTF8.self)
    }

    /// Returns the bytes that `text` stands for, or nil when it is not how ``encode(_:)`` writes them.
    static func decode(_ text: some StringProtocol) -> Data? {
        var bytes = Data()
        var buffer: UInt16 = 0
        var bufferedBits = 0
        for character in text.utf8 {
            guard let value = alphabet.firstIndex(of: character) else { return nil }
            buffer = (buffer << bitsPerCharacter) | UInt16(value)
            bufferedBits += bitsPerCharacter
            if bufferedBits >= bitsPerByte {
                bufferedBits -= bitsPerByte
                bytes.append(UInt8(truncatingIfNeeded: buffer >> bufferedBits))
            }
        }
        let spareBits = buffer & ((1 << bufferedBits) - 1)
        return bufferedBits < bitsPerCharacter && spareBits == 0 ? bytes : nil
    }
}
