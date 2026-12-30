import Foundation

/// Reads the fields of an object in the order they come, and refuses it when it is too short for one.
struct ByteReader {
    /// What has not been read yet.
    private(set) var remaining: Data

    init(_ bytes: Data) {
        remaining = bytes
    }

    /// Reads the next `count` bytes.
    mutating func read(_ count: Int) throws -> Data {
        try require(count >= 0 && count <= remaining.count)
        defer { remaining = remaining.dropFirst(count) }
        return Data(remaining.prefix(count))
    }

    /// Reads an integer, the most significant byte first.
    mutating func readInteger<Integer: FixedWidthInteger>(_ type: Integer.Type) throws -> Integer {
        try read(type.bitWidth / 8).reduce(0) { $0 << 8 | Integer($1) }
    }

    /// Reads the format and the suite, which begin every signed object.
    mutating func readFormatAndSuite() throws {
        try require(try readInteger(UInt8.self) == SealingSuite.format)
        try require(try readInteger(UInt8.self) == SealingSuite.identifier, .unknownSuite)
    }

    /// Reads the format and the suite of an object that measures exactly `byteCount` bytes, them included.
    mutating func readFormatAndSuite(ofObjectWith byteCount: Int) throws {
        let actualByteCount = remaining.count
        try readFormatAndSuite()
        try require(actualByteCount == byteCount)
    }
}

extension Data {
    /// Creates the bytes of an integer, the most significant first.
    init(bigEndian value: some FixedWidthInteger) {
        self = Swift.withUnsafeBytes(of: value.bigEndian) { Data($0) }
    }
}
