// swift-format-ignore-file: NeverForceUnwrap
import Foundation
import ImageIO
import Testing
import WinkTransfer
import zlib

@testable import Wink

/// A PNG as an iPhone writes it: RGBA rows deflated in two halves, with an iDOT index to the second.
func iPhoneCapture(width: Int, height: Int, depth: Int) throws -> Data {
    var png = Data([137, 80, 78, 71, 13, 10, 26, 10])
    func word(_ value: Int) -> Data { withUnsafeBytes(of: UInt32(value).bigEndian) { Data($0) } }
    func chunk(_ type: String, _ content: Data) -> Data {
        let body = Data(type.utf8) + content
        return word(content.count) + body
            + word(Int(body.withUnsafeBytes { crc32(0, $0.bindMemory(to: UInt8.self).baseAddress, uInt($0.count)) }))
    }
    // Each half ends its own stream state, so the second can be read without the first.
    func deflated(_ rows: Data, last: Bool) throws -> Data {
        var stream = z_stream()
        try #require(
            deflateInit2_(&stream, 1, Z_DEFLATED, -15, 8, Z_DEFAULT_STRATEGY, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK
        )
        defer { deflateEnd(&stream) }
        var out = Data(count: rows.count + rows.count / 100 + 64)
        let room = uInt(out.count)
        let status = out.withUnsafeMutableBytes { to in
            rows.withUnsafeBytes { from in
                stream.next_in = UnsafeMutablePointer(mutating: from.bindMemory(to: UInt8.self).baseAddress!)
                stream.avail_in = uInt(from.count)
                stream.next_out = to.bindMemory(to: UInt8.self).baseAddress!
                stream.avail_out = room
                return deflate(&stream, last ? Z_FINISH : Z_SYNC_FLUSH)
            }
        }
        try #require(status == (last ? Z_STREAM_END : Z_OK) && stream.avail_in == 0)
        return out.prefix(Int(stream.total_out))
    }
    func parts(_ data: Data) -> Data {
        stride(from: 0, to: data.count, by: 16_384).reduce(into: Data()) {
            $0 += chunk("IDAT", Data(data.dropFirst($1).prefix(16_384)))
        }
    }

    let pixel = depth / 2
    var rows = Data(capacity: height * (width * pixel + 1))
    for y in 0..<height {
        rows.append(0)
        for x in 0..<width {
            // Flat areas, a gradient and some detail, opaque.
            let shade = (x / 40 + y / 60) % 5 == 0 ? UInt8(truncatingIfNeeded: (x &* 31) ^ (y &* 17)) : UInt8(y * 255 / height)
            for value in [shade, 90, UInt8(x * 255 / width), 255] {
                rows.append(value)
                if depth == 16 { rows.append(value) }
            }
        }
    }
    let half = height / 2
    let split = half * (width * pixel + 1)
    let first = Data([0x78, 1]) + (try deflated(rows.prefix(split), last: false))
    let sum = rows.withUnsafeBytes { adler32(1, $0.bindMemory(to: UInt8.self).baseAddress, uInt($0.count)) }
    let second = try deflated(Data(rows.dropFirst(split)), last: true) + word(Int(sum))
    let bands = parts(first)
    png += chunk("IHDR", word(width) + word(height) + Data([UInt8(depth), 6, 0, 0, 0]))
    png += chunk("sRGB", Data([0]))
    png += chunk("iDOT", [2, 0, half, 40, half, height - half, 40 + bands.count].reduce(into: Data()) { $0 += word($1) })
    return png + bands + parts(second) + chunk("IEND", Data())
}

@Suite struct CaptureTransferTests {
    private let folder = testFolder.appendingPathComponent(UUID().uuidString)

    @Test(arguments: [8, 16])
    func anIPhoneCaptureTravelsAsAnExactPacket(depth: Int) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("capture.png")
        let original = try iPhoneCapture(width: 402, height: 874, depth: depth)
        try original.write(to: file)
        let media = try #require(await WinkMedia.prepareImageOrAudio(file: file, contentType: "image/png", scratch: folder))
        #expect(media.marker == "wnkt1")
        #expect(media.originalSize == original.count) // the PC refuses the packet when it is not
        let packet = try Data(contentsOf: media.url)
        #expect(packet.count < original.count)
        #expect(packet[5] == 4) // PNG Exact
        // The packet won: nothing else was tried.
        #expect(try FileManager.default.contentsOfDirectory(atPath: media.directory.path) == ["payload.wnkt"])
        guard
            case .png(let restored) = try WinkTransfer.restore(
                TransferPacket(file: media.url),
                to: folder.appendingPathComponent("restored")
            )
        else {
            Issue.record("Not a PNG")
            return
        }
        #expect(try Data(contentsOf: restored) == original)
    }

    /// An iPhone on its side can have an odd number of rows, which PNG Exact does not take.
    @Test(arguments: [8, 16])
    func aCaptureNoPacketReducesIsRepacked(depth: Int) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("capture.png")
        let original = try iPhoneCapture(width: 874, height: 401, depth: depth)
        try original.write(to: file)
        let media = try #require(await WinkMedia.prepareImageOrAudio(file: file, contentType: "image/png", scratch: folder))
        #expect(media.marker == nil && media.url.lastPathComponent == "screen.png")
        let repacked = try Data(contentsOf: media.url)
        #expect(repacked.count < original.count)
        #expect(try pixels(repacked) == pixels(original))
    }

    /// Every sample, as the system decodes it.
    private func pixels(_ png: Data) throws -> Data {
        let source = try #require(CGImageSourceCreateWithData(png as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        return try #require(image.dataProvider?.data) as Data
    }

    @Test func aCaptureCancelledHalfWayLeavesNothing() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("capture.png")
        let scratch = folder
        try iPhoneCapture(width: 804, height: 1748, depth: 16).write(to: file)
        let work = Task { await WinkMedia.prepareImageOrAudio(file: file, contentType: "image/png", scratch: scratch) }
        let prepared = { try FileManager.default.contentsOfDirectory(atPath: scratch.path).filter { $0.hasPrefix("media-") } }
        let limit = ContinuousClock.now + .seconds(20)
        while try prepared().isEmpty {
            try #require(ContinuousClock.now < limit, "it never started")
            await Task.yield()
        }
        work.cancel()
        #expect(await work.value == nil)
        #expect(try prepared().isEmpty)
    }

    /// 393 and 375 points at three pixels each are an odd number of rows; everything else is taken whole.
    @Test func aWholeCaptureHasAnEvenNumberOfRows() {
        #expect(CaptureArea.height(ofWhole: 393, scale: 3) == 392)
        #expect(CaptureArea.height(ofWhole: 375, scale: 3) == 374)
        for (height, scale) in [(852, 3), (440, 3), (375, 2), (667, 2), (1024, 2)] as [(CGFloat, CGFloat)] {
            #expect(CaptureArea.height(ofWhole: height, scale: scale) == height)
        }
    }

    @Test func whatIsLoggedOfACaptureIsOnlyItsSizesAndItsTime() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent("a secret name.png")
        try iPhoneCapture(width: 40, height: 60, depth: 8).write(to: file)
        let pixels = try #require(WinkPNG.pixels(of: file))
        #expect(
            WinkMedia.preparedNote("image/png", pixels: pixels, from: 900, to: 400, milliseconds: 12)
                == "image/png 40×60: 900 → 400 bytes in 12 ms"
        )
        try Data("not a picture, whatever its name says".utf8).write(to: file)
        #expect(WinkPNG.pixels(of: file) == nil)
    }
}
