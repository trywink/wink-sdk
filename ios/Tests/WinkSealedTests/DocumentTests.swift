import Foundation
import XCTest

@testable import WinkSealed

/// What a document must say to agree with its envelope, beyond the vectors.
@available(macOS 26, iOS 26, *)
final class DocumentTests: XCTestCase {
    private let id = "20261216T101530Z-aaaa"
    private let channel = Data(count: 16)
    private let now = Date(timeIntervalSince1970: 1_797_417_000)

    private func open(_ document: String, kind: Envelope.Kind, now: Date? = nil) throws -> OpenedEnvelope {
        let host = try Identity()
        let phone = try Identity()
        let bytes = try host.seal(Data(document.utf8), kind: kind, channel: channel, id: id, recipients: [phone.keys])
        return try phone.open(
            bytes,
            channel: channel,
            trust: .device(host: host.keys),
            now: now ?? self.now,
            seen: [],
            latestForgotten: nil
        )
    }

    private func presence(at time: String) -> String {
        #"{"handles":{"captures":true,"recordings":false,"voice":true},"attended":true,"at":"\#(time)"}"#
    }

    private func assertDisagrees(_ time: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try open(presence(at: time), kind: .presence), time, file: file, line: line) { error in
            XCTAssertEqual(error as? SealError, .disagrees, time, file: file, line: line)
        }
    }

    /// A single entry may have keys that the reader does not know, and only a bundle is refused for this one.
    func testAnEntryWithAReceiptKeyOpens() throws {
        let entry =
            #"{"id":"20261216T101530Z-aaaa","thread":"20261216T101000Z-bbbb","at":"2026-12-16T10:15:30Z","#
            + #""kind":"note","text":"x","receipt":{}}"#
        XCTAssertNoThrow(try open(entry, kind: .entry))
    }

    /// A presence whose time is not in UTC and with its `Z` is refused, as in the browser.
    func testAPresenceMustSayItsTimeInUTC() throws {
        XCTAssertNoThrow(try open(presence(at: "2026-12-16T10:15:30Z"), kind: .presence))
        assertDisagrees("2026-12-16T10:15:30+00:00")
        assertDisagrees("2026-12-16T11:15:30+01:00")
        assertDisagrees("2026-12-16T10:15:30")
    }

    /// Foundation would take these times for others of the next day or month.
    func testAPresenceMustSayARealTime() throws {
        XCTAssertNoThrow(try open(presence(at: "2026-02-28T10:00:00Z"), kind: .presence))
        assertDisagrees("2026-02-30T10:00:00Z")
        assertDisagrees("2026-12-16T24:00:00Z")
    }

    func testAPresenceKeepsTheFractionsOfItsTime() throws {
        let second = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-16T10:15:30Z"))
        let time = second.addingTimeInterval(0.123)
        let opened = try open(presence(at: "2026-12-16T10:15:30.123Z"), kind: .presence, now: time)
        let presenceAt = try XCTUnwrap(opened.presenceAt)
        XCTAssertEqual(presenceAt.timeIntervalSince1970, time.timeIntervalSince1970, accuracy: 0.00001)
    }

    func testADocumentMustBeInUTF8() throws {
        let host = try Identity()
        let phone = try Identity()
        let document = try XCTUnwrap(#"{"id":"\#(id)","text":"hello"}"#.data(using: .utf16LittleEndian))
        XCTAssertThrowsError(
            try phone.seal(document, kind: .instruction, channel: channel, id: id, recipients: [host.keys])
        )
    }
}
