import Foundation
import XCTest

@testable import WinkSealed

@available(macOS 26, iOS 26, *)
final class EnvelopeTests: XCTestCase {
    /// The moment that the vectors were sealed around.
    private let now = Date(timeIntervalSince1970: 1_797_417_000)

    func testReaders() throws {
        let vectors = try VectorFile.readers.read()
        let parties = try Parties()
        for row in vectors.rows() {
            let state = (vectors["state"] as! Row).merging(row["state"] as? Row ?? [:]) { _, own in own }
            let expected = row["expect"] as! Row
            let name = row.text("name")
            let reader = row.text("reader")
            let trust: Trust =
                reader == "host"
                ? .host(devices: [parties["phone"].keys, parties["page"].keys])
                : .device(host: parties["host"].keys)

            do {
                let opened = try parties[reader].open(
                    row.bytes("envelope"),
                    channel: vectors.bytes("channel"),
                    trust: trust,
                    now: state.time("now")!,
                    seen: Set(state["seen"] as! [String]),
                    latestForgotten: state.time("latestForgotten"),
                    presenceAt: state.isoTime("presenceAt")
                )
                XCTAssertEqual(String(describing: opened.envelope.kind), expected["open"] as? String, name)
                if let presenceAt = expected.isoTime("presenceAt") { XCTAssertEqual(opened.presenceAt, presenceAt) }
                if let ids = expected["entries"] as? [String] {
                    let document = try JSONSerialization.jsonObject(with: opened.document) as! Row
                    XCTAssertEqual(document.rows("entries").map { $0.text("id") }, ids)
                }
            } catch let error as SealError {
                XCTAssertEqual(error.rawValue, (expected["drop"] ?? expected["hold"]) as? String, name)
            }
        }
    }

    func testEnvelopesAreReadAndSealedAsTheVectors() throws {
        let vectors = try VectorFile.envelopes.read()
        let parties = try Parties()
        for row in vectors.rows() {
            let bytes = row.bytes("envelope")
            let envelope = try Envelope(bytes)
            let document = Data(row.text("document").utf8)
            XCTAssertEqual(envelope.header, row.bytes("header"))
            XCTAssertEqual(envelope.body, row.bytes("body"))
            XCTAssertEqual(bytes, envelope.header + envelope.body + row.bytes("signature"))
            XCTAssertEqual(try Envelope.padded(document), row.bytes("padded"))

            let sender = parties[row.text("sender")]
            let recipients = row.rows("recipients").map { parties[$0.text("name")] }
            let sealedAgain = try sender.seal(
                document,
                kind: envelope.kind,
                state: envelope.state,
                channel: envelope.channel,
                id: envelope.id,
                about: envelope.about,
                recipients: recipients.map(\.keys),
                files: envelope.files
            )
            for (recipient, wrappedKey) in zip(recipients, envelope.wrappedContentKeys) {
                let context = envelope.channel + Data(envelope.id.utf8) + recipient.keys.kid
                let contentKey = try recipient.unwrap(wrappedKey, info: Purpose.contentKey.label, aad: context)
                XCTAssertEqual(contentKey, row.bytes("cek"))

                let isForTheHost = envelope.kind == .instruction
                let trust: Trust = isForTheHost ? .host(devices: [sender.keys]) : .device(host: sender.keys)
                for sealed in [bytes, sealedAgain] {
                    let opened = try recipient.open(
                        sealed,
                        channel: vectors.bytes("channel"),
                        trust: trust,
                        now: now,
                        seen: [],
                        latestForgotten: nil
                    )
                    XCTAssertEqual(opened.document, document)
                }
            }
        }
    }

    func testFiles() throws {
        for row in try VectorFile.files.read().rows() {
            let plain = Data((0..<(row["plaintextSize"] as! Int)).map { UInt8($0 % 251) })
            let file = try SealedFile(plain, key: row.bytes("key"))
            XCTAssertEqual(file.sha256, row.bytes("sha256"))
            if row["ciphertext"] != nil { XCTAssertEqual(file.ciphertext, row.bytes("ciphertext")) }

            var reader = ByteReader(file.ciphertext)
            for chunk in row.rows("chunks") {
                let sealed = try reader.read(chunk["size"] as! Int)
                let nonce = SealedFile.nonce(ofChunk: UInt32(chunk["index"] as! Int), isLast: chunk["last"] as! Bool)
                XCTAssertEqual(nonce, chunk.bytes("nonce"))
                XCTAssertEqual(sealed.prefix(32), chunk.bytes("head"))
                XCTAssertEqual(sealed.suffix(32), chunk.bytes("tail"))
            }
            XCTAssertTrue(reader.remaining.isEmpty)

            XCTAssertEqual(try SealedFile.open(file.ciphertext, key: file.key, sha256: file.sha256), plain)
            var wrongDigest = file.sha256
            wrongDigest[0] ^= 1
            XCTAssertThrowsError(try SealedFile.open(file.ciphertext, key: file.key, sha256: wrongDigest))
            let cut = file.ciphertext.dropLast()
            XCTAssertThrowsError(try SealedFile.open(cut, key: file.key, sha256: SealingSuite.digest(cut)))
        }
    }

    /// A file on disk is sealed chunk by chunk, into what the one in memory would be.
    func testAFileOnDiskIsSealedAsOneInMemory() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let source = folder.appendingPathComponent("plain")
        let scratch = folder.appendingPathComponent("sealed")

        for size in [0, 1, SealedFile.chunkByteCount, SealedFile.chunkByteCount + 1] {
            let plain = Data((0..<size).map { UInt8($0 % 251) })
            try plain.write(to: source)
            let sealed = try SealedFile.seal(source: source, size: size, scratch: scratch)
            let inMemory = try SealedFile(plain, key: sealed.key)
            XCTAssertEqual(try Data(contentsOf: scratch), inMemory.ciphertext)
            XCTAssertEqual(sealed.sha256, inMemory.sha256)

            XCTAssertThrowsError(try SealedFile.seal(source: source, size: size + 1, scratch: scratch))
            if size > 0 { XCTAssertThrowsError(try SealedFile.seal(source: source, size: size - 1, scratch: scratch)) }
        }
    }
}
