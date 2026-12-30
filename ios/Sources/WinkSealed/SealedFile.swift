import Foundation

#if os(Linux)
import Crypto
#else
import CryptoKit
#endif

/// A file sealed under a key of its own, in chunks (docs/SEALED-FORMAT.md#files).
public struct SealedFile: Sendable {
    /// The sealed bytes.
    public let ciphertext: Data
    /// The key that opens them.
    public let key: Data
    /// The SHA-256 of ``ciphertext``.
    public let sha256: Data

    /// Seals a file that is in memory.
    public init(_ plain: Data) throws {
        try self.init(plain, key: SealingSuite.randomBytes(ByteCount.contentKey))
    }

    init(_ plain: Data, key: Data) throws {
        self.key = key
        ciphertext = try Self.sealedChunks(of: plain, key: key)
        sha256 = SealingSuite.digest(ciphertext)
    }

    /// Opens a file, after checking its digest.
    public static func open(_ ciphertext: Data, key: Data, sha256: Data) throws -> Data {
        try require(SealingSuite.digest(ciphertext) == sha256, .cannotOpen)

        var plain = Data()
        try forEachChunk(of: ciphertext, byteCount: chunkByteCount + ByteCount.tag) { chunk, index, isLast in
            let isEmptyAfterOthers = index > 0 && chunk.count == ByteCount.tag
            try require(!isEmptyAfterOthers, .cannotOpen)
            plain += try SealingSuite.decrypt(chunk, key: key, nonce: nonce(ofChunk: index, isLast: isLast))
        }
        return plain
    }
}

// MARK: - Sizes

extension SealedFile {
    /// Returns how many bytes a file has once it is sealed: its own, and a tag for each chunk.
    package static func sealedByteCount(ofPlain byteCount: Int) -> Int {
        byteCount + ByteCount.tag * chunkCount(of: byteCount, by: chunkByteCount)
    }

    /// Returns how many bytes a sealed file has once it is opened.
    package static func plainByteCount(ofSealed byteCount: Int) -> Int {
        byteCount - ByteCount.tag * chunkCount(of: byteCount, by: chunkByteCount + ByteCount.tag)
    }

    /// Counts the chunks of a file, which has one even if it is empty.
    private static func chunkCount(of byteCount: Int, by size: Int) -> Int {
        max(1, (byteCount + size - 1) / size)
    }
}

// MARK: - Chunks

extension SealedFile {
    /// How many bytes of a file go in each chunk but the last, which may have fewer.
    static let chunkByteCount = 1_048_576

    /// Returns the nonce of a chunk, which says its place and whether the file ends there.
    static func nonce(ofChunk index: UInt32, isLast: Bool) -> Data {
        Data(count: 7) + Data(bigEndian: index) + [isLast ? 1 : 0]
    }

    private static func sealedChunks(of plain: Data, key: Data) throws -> Data {
        var ciphertext = Data()
        try forEachChunk(of: plain, byteCount: chunkByteCount) { chunk, index, isLast in
            ciphertext += try SealingSuite.encrypt(chunk, key: key, nonce: nonce(ofChunk: index, isLast: isLast))
        }
        return ciphertext
    }

    /// Calls `body` with each chunk, its index and whether it is the last.
    ///
    /// An empty file is one empty chunk.
    private static func forEachChunk(
        of bytes: Data,
        byteCount: Int,
        _ body: (_ chunk: Data, _ index: UInt32, _ isLast: Bool) throws -> Void
    ) throws {
        var remaining = bytes
        var index: UInt32 = 0
        repeat {
            let chunk = remaining.prefix(byteCount)
            remaining = remaining.dropFirst(byteCount)
            try body(chunk, index, remaining.isEmpty)
            index += 1
        } while !remaining.isEmpty
    }
}

// MARK: - Files on disk

extension SealedFile {
    /// Seals a file on disk into another, chunk by chunk, so that it never has to fit in memory.
    ///
    /// - Parameters:
    ///   - source: The file.
    ///   - size: How many bytes it has.
    ///   - scratch: Where to write the sealed bytes. Use them only once this returns.
    /// - Returns: The key that opens them, and their SHA-256.
    /// - Throws: An error when `source` does not have `size` bytes, among others.
    package static func seal(source: URL, size: Int, scratch: URL) throws -> (key: Data, sha256: Data) {
        let input = try FileHandle(forReadingFrom: source)
        defer { try? input.close() }
        let output = try emptyProtectedFile(at: scratch)
        defer { try? output.close() }

        let key = SealingSuite.randomBytes(ByteCount.contentKey)
        var hash = SHA256()
        var remaining = size
        var index: UInt32 = 0
        repeat {
            let chunk = try input.readExactly(min(remaining, chunkByteCount))
            remaining -= chunk.count
            let isLast = remaining == 0
            let sealed = try SealingSuite.encrypt(chunk, key: key, nonce: nonce(ofChunk: index, isLast: isLast))
            hash.update(data: sealed)
            try output.write(contentsOf: sealed)
            index += 1
        } while remaining > 0

        let hasMoreBytes = try input.read(upToCount: 1)?.isEmpty == false
        guard !hasMoreBytes else { throw CocoaError(.fileReadUnknown) }
        try output.synchronize()
        return (key, Data(hash.finalize()))
    }

    private static func emptyProtectedFile(at url: URL) throws -> FileHandle {
        #if os(iOS)
        try Data().write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try Data().write(to: url, options: .atomic)
        #endif
        return try FileHandle(forWritingTo: url)
    }
}

extension FileHandle {
    /// Reads `count` bytes, or throws when the file ends before.
    fileprivate func readExactly(_ count: Int) throws -> Data {
        var bytes = Data()
        while bytes.count < count {
            guard let part = try read(upToCount: count - bytes.count), !part.isEmpty else { throw CocoaError(.fileReadUnknown) }
            bytes.append(part)
        }
        return bytes
    }
}
