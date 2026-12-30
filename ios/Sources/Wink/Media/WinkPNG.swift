import Foundation
import zlib

/// Makes a PNG smaller without changing its image: what it has compressed is compressed again, as much as it can be.
enum WinkPNG {
    enum Failure: Error {
        /// It is not a PNG, or it is broken.
        case invalid
        /// It is of a kind that is left as it is.
        case unsupported
        /// It is larger than what is done here.
        case limit
        /// The compression failed.
        case compression
    }

    private static let maximumByteCount = 64 * 1024 * 1024

    /// Writes a smaller version of a PNG, and nothing when it would not be smaller.
    ///
    /// - Throws: Why it cannot be done.
    static func optimize(_ input: URL, to output: URL) throws {
        let original = try Data(contentsOf: input, options: .mappedIfSafe)
        guard original.count <= maximumByteCount else { throw Failure.limit }
        let file = try PNGFile(original)
        let smaller = file.replacingImage(with: try deflated(file.rows()))
        if smaller.count < original.count { try smaller.write(to: output, options: .atomic) }
    }

    /// Returns the size of a PNG in pixels, or nil when the file is not one.
    static func pixels(of file: URL) -> (width: Int, height: Int)? {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        guard let start = try? handle.read(upToCount: 24), start.count == 24, start[1...3].elementsEqual("PNG".utf8) else { return nil }
        return (Int(start.word(at: 16)), Int(start.word(at: 20)))
    }

    private static func deflated(_ rows: Data) throws -> Data {
        var compressed = Data(count: Int(compressBound(uLong(rows.count))))
        var byteCount = uLongf(compressed.count)
        let status = compressed.withUnsafeMutableBytes { output in
            rows.withUnsafeBytes { input in
                compress2(
                    output.bindMemory(to: UInt8.self).baseAddress,
                    &byteCount,
                    input.bindMemory(to: UInt8.self).baseAddress,
                    uLong(input.count),
                    Z_BEST_COMPRESSION
                )
            }
        }
        guard status == Z_OK else { throw Failure.compression }
        return compressed.prefix(Int(byteCount))
    }
}

// MARK: - The file

/// A PNG taken apart: its image, and what goes before and after it.
private struct PNGFile {
    private static let signature = Data([137, 80, 78, 71, 13, 10, 26, 10])

    private let header: PNGHeader
    private let before: Data
    /// The compressed image, whole.
    private let image: Data
    private let after: Data

    /// Reads a file, and checks every chunk of it.
    ///
    /// - Throws: ``WinkPNG/Failure/invalid`` when it breaks the format, or ``WinkPNG/Failure/unsupported`` when it has something that
    ///   could stop being true with another image.
    init(_ file: Data) throws {
        guard file.starts(with: Self.signature) else { throw WinkPNG.Failure.invalid }
        var header: PNGHeader?
        var image = Data()
        /// Where the image is in the file, once it has begun.
        var imageRange: Range<Int>?
        var isWhole = false
        var offset = Self.signature.count
        while offset < file.count {
            let chunk = try PNGChunk(in: file, at: offset)
            guard (header == nil) == (chunk.type == "IHDR") else { throw WinkPNG.Failure.invalid }
            switch chunk.type {
            case "IHDR":
                header = try PNGHeader(chunk.content)
            case "PLTE":
                let isPalette = (1...768).contains(chunk.content.count) && chunk.content.count % 3 == 0
                guard imageRange == nil, isPalette else { throw WinkPNG.Failure.invalid }
            case "IDAT":
                // The parts of the image go together.
                guard imageRange == nil || imageRange?.upperBound == offset else { throw WinkPNG.Failure.invalid }
                imageRange = (imageRange?.lowerBound ?? offset)..<chunk.end
                image.append(chunk.content)
            case "IEND":
                guard imageRange != nil, chunk.content.isEmpty, chunk.end == file.count else { throw WinkPNG.Failure.invalid }
                isWhole = true
            default:
                guard chunk.isAncillary, !chunk.isOfAnAnimation else { throw WinkPNG.Failure.unsupported }
            }
            offset = chunk.end
        }
        guard isWhole, let header, let imageRange, !image.isEmpty else { throw WinkPNG.Failure.invalid }
        self.header = header
        self.image = image
        before = file[..<imageRange.lowerBound]
        after = file[imageRange.upperBound...]
    }

    /// Returns the file with its image compressed otherwise.
    func replacingImage(with compressed: Data) -> Data {
        before + PNGChunk.encoded("IDAT", compressed) + after
    }

    /// Returns the rows of the image, each with the byte that says how it was filtered.
    ///
    /// - Throws: ``WinkPNG/Failure/invalid`` when they are not those that the header announces.
    func rows() throws -> Data {
        let byteCount = header.imageByteCount
        // One byte more, to see if there is too much.
        var rows = Data(count: byteCount + 1)
        var stream = z_stream()
        guard inflateInit_(&stream, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else { throw WinkPNG.Failure.compression }
        defer { inflateEnd(&stream) }
        let status = rows.withUnsafeMutableBytes { output in
            image.withUnsafeBytes { input in
                stream.next_in = UnsafeMutablePointer(mutating: input.bindMemory(to: UInt8.self).baseAddress)
                stream.avail_in = uInt(input.count)
                stream.next_out = output.bindMemory(to: UInt8.self).baseAddress
                stream.avail_out = uInt(output.count)
                return inflate(&stream, Z_FINISH)
            }
        }
        guard status == Z_STREAM_END, stream.total_out == byteCount, stream.avail_in == 0 else { throw WinkPNG.Failure.invalid }
        rows.removeLast()
        let lastFilter = 4
        let hasKnownFilters = stride(from: 0, to: byteCount, by: header.rowByteCount).allSatisfy { rows[$0] <= lastFilter }
        guard hasKnownFilters else { throw WinkPNG.Failure.invalid }
        return rows
    }
}

/// The size of the image and how it is written.
private struct PNGHeader {
    private static let maximumImageByteCount = 16 * 1024 * 1024
    /// How many values a pixel has in each type of colour that is taken: 2 is RGB and 6 is RGBA.
    private static let channelCounts: [UInt8: Int] = [2: 3, 6: 4]

    /// How many bytes a row takes, with the one that says its filter.
    let rowByteCount: Int
    let imageByteCount: Int

    /// Reads the content of the first chunk.
    ///
    /// - Throws: ``WinkPNG/Failure/unsupported`` when it is not an image in colour of 8 or 16 bits, not interlaced.
    init(_ content: Data) throws {
        guard content.count == 13 else { throw WinkPNG.Failure.invalid }
        let bytes = [UInt8](content)
        let width = Int(content.word(at: 0))
        let height = Int(content.word(at: 4))
        let sizes = 1...Int(Int32.max)
        guard sizes.contains(width), sizes.contains(height) else { throw WinkPNG.Failure.invalid }

        let bitDepth = Int(bytes[8])
        // The methods of compression and of filtering, and whether it is interlaced.
        let isPlain = bytes[10...12].allSatisfy { $0 == 0 }
        guard [8, 16].contains(bitDepth), let channelCount = Self.channelCounts[bytes[9]], isPlain else {
            throw WinkPNG.Failure.unsupported
        }
        rowByteCount = width * channelCount * bitDepth / 8 + 1
        guard rowByteCount <= Self.maximumImageByteCount / height else { throw WinkPNG.Failure.limit }
        imageByteCount = rowByteCount * height
    }
}

/// One of the pieces of a PNG: its length, its type, its content and a checksum of the last two.
private struct PNGChunk {
    /// What each one has besides its content, in bytes.
    private static let overhead = 12

    let type: String
    let content: Data
    /// Where the next one begins.
    let end: Int

    /// Whether who does not know it can leave it out.
    var isAncillary: Bool { type.first?.isLowercase == true }
    var isOfAnAnimation: Bool { ["acTL", "fcTL", "fdAT"].contains(type) }

    init(in file: Data, at start: Int) throws {
        guard file.count - start >= Self.overhead else { throw WinkPNG.Failure.invalid }
        let length = Int(file.word(at: start))
        guard length <= file.count - start - Self.overhead else { throw WinkPNG.Failure.invalid }
        let contentStart = start + 8
        let contentEnd = contentStart + length
        let type = String(decoding: file[start + 4..<contentStart], as: UTF8.self)
        let hasLetters = type.count == 4 && type.allSatisfy { $0.isASCII && $0.isLetter }
        // The third letter is always a capital.
        guard hasLetters, type.dropFirst(2).first?.isUppercase == true else { throw WinkPNG.Failure.invalid }
        guard Self.checksum(of: file[start + 4..<contentEnd]) == file.word(at: contentEnd) else { throw WinkPNG.Failure.invalid }
        self.type = type
        content = file[contentStart..<contentEnd]
        end = contentEnd + 4
    }

    static func encoded(_ type: String, _ content: Data) -> Data {
        let body = Data(type.utf8) + content
        return Data(word: UInt32(content.count)) + body + Data(word: checksum(of: body))
    }

    private static func checksum(of bytes: Data) -> UInt32 {
        let checksum = bytes.withUnsafeBytes { crc32(0, $0.bindMemory(to: UInt8.self).baseAddress, uInt($0.count)) }
        return UInt32(checksum)
    }
}

extension Data {
    /// The four bytes of a number, the highest first.
    fileprivate init(word: UInt32) {
        self = Swift.withUnsafeBytes(of: word.bigEndian) { Data($0) }
    }

    /// Reads the number whose first byte is at an offset.
    fileprivate func word(at offset: Int) -> UInt32 {
        self[startIndex + offset..<startIndex + offset + 4].reduce(0) { $0 << 8 | UInt32($1) }
    }
}
