import Foundation
import Testing

@testable import WinkProtocol

struct ReceiptTests {
    @Test func statesOnlyGoForward() {
        #expect(Receipt.State.received < .working)
        #expect(Receipt.State.working < .done)
        #expect(!(Receipt.State.done < .failed))
        #expect(Receipt.State.done.isFinal && Receipt.State.failed.isFinal)
    }

    @Test func theTextGoesInTheFieldOfItsState() throws {
        let failed = Receipt(id: "a", state: .failed, note: "No access")
        #expect(failed.reason == "No access" && failed.note == "No access")
        #expect(failed.step == nil && failed.reply == nil)

        let done = try encode(Receipt(id: "a", state: .done, note: nil))
        #expect(!done.contains("reply") && !done.contains("step"))
        #expect(try decode(Receipt.self, #"{"id":"a","state":"done","at":"2026-12-04T11:58:44Z"}"#).state == .done)
    }

    @Test func aLongTextIsCutBetweenCharacters() {
        #expect(Receipt.capped("short") == "short")

        let threeByteCharacters = String(repeating: "€", count: 6000)
        let capped = Receipt.capped(threeByteCharacters)
        #expect(capped.utf8.count <= Receipt.maxNoteBytes)
        #expect(capped.utf8.count > Receipt.maxNoteBytes - 3)
        #expect(capped.allSatisfy { $0 == "€" })
    }
}
