import Foundation
import Testing

@testable import WinkProtocol

struct IdentifierTests {
    @Test func identifiersSortByTimeAndAreSafeNames() {
        let early = WinkProtocol.makeID(at: Date(timeIntervalSince1970: 1_800_000_000))
        let late = WinkProtocol.makeID(at: Date(timeIntervalSince1970: 1_800_000_060))
        #expect(early < late)
        #expect(early.hasPrefix("20270115T080000Z-"))
        #expect(WinkProtocol.isValidID(early))
        #expect(!WinkProtocol.isValidID("../etc"))
        #expect(!WinkProtocol.isValidID("a/b"))
    }

    @Test func anIdentifierSaysItsTime() {
        let time = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(WinkProtocol.time(of: WinkProtocol.makeID(at: time)) == time)
        #expect(WinkProtocol.time(of: "20270115T080000Z-3f2a") == time)
        for text in ["20270115T080000Z", "20270115T080000Z-3F2A", "20270230T080000Z-3f2a", "20270115T080000Z-3f2a\n", "hello"] {
            #expect(WinkProtocol.time(of: text) == nil, "\(text)")
        }
    }

    @Test func fileNamesAreChecked() {
        #expect(WinkProtocol.isValidFileName("capture.png"))
        #expect(WinkProtocol.isValidFileName("2026-12-04 11.58.39 video.mp4"))
        #expect(!WinkProtocol.isValidFileName("../x.png"))
        #expect(!WinkProtocol.isValidFileName(".hidden"))
        #expect(!WinkProtocol.isValidFileName("a/b.png"))
    }
}
