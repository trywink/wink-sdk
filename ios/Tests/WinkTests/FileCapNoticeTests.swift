import Foundation
import Testing

@testable import Wink

@MainActor struct FileCapNoticeTests {
    @Test func fileTransferLimitSurvivesRestartUntilMidnightUTC() async throws {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let midnight = Date(timeIntervalSince1970: (floor(Date().timeIntervalSince1970 / 86400) + 1) * 86400)
        for refusal in [
            Refusal(.overCap, code: "over_cap", retryAt: midnight, cap: .files),
            Refusal(.other, code: "file_budget", retryAt: midnight),
        ] {
            await transport.answer(.refused(refusal))
            let id = try #require(courier.send(text: "quota", attachments: []))
            await courier.refresh()
            let restored = Courier(folder: path)
            #expect(restored.notice(id, now: midnight.addingTimeInterval(-1)) == .limit(.files, retryAt: midnight))
            #expect(restored.notice(id, now: midnight) == nil)
            await courier.refresh()
            #expect(await transport.sent.filter { $0.instruction.id == id }.count == 1)
        }
    }

    #if os(iOS)
    @Test func aLimitSaysTheDayAndTheTimeItOpensButNotTheYear() {
        let region = Wink.region
        defer { Wink.region = region }
        Wink.region = Locale(identifier: "en_US")
        let opens = Date(timeIntervalSince1970: 1_800_426_600) // 20 January 2027, 6:30 UTC
        let text = DeliveryNotice.limit(.files, retryAt: opens).text
        #expect(text.contains("Jan 20") && !text.contains("2027"), "\(text)")
    }
    #endif
}
