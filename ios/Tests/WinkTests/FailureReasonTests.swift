import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor struct FailureReasonTests {
    static let codes = [
        "text_too_long", "attachment_invalid", "attachment_too_large", "recording_too_long", "attachment_unreadable",
        "conversation_unknown", "host_outdated", "task_damaged", "task_unreadable", "cancelled", "agent_stopped",
        "agent_interrupted", "host_stopped",
    ]

    @Test func theCodeTravelsOnlyWithAFailureAndNeverSpoilsIt() throws {
        let id = WinkProtocol.makeID()
        let at = Date(timeIntervalSince1970: 0)
        let failed = Receipt(id: id, state: .failed, at: at, reason: "Why", code: "cancelled", detail: "wink/a")
        #expect(try WinkProtocol.decoder().decode(Receipt.self, from: WinkProtocol.encoder().encode(failed)) == failed)
        #expect(Receipt(id: id, state: .done, reply: "Yes", code: "cancelled", detail: "x").code == nil)
        #expect(Receipt(id: id, state: .failed, reason: "Why", detail: "x").detail == nil)
        var document = try #require(JSONSerialization.jsonObject(with: WinkProtocol.encoder().encode(failed)) as? [String: Any])
        (document["code"], document["detail"]) = (7, ["x"])
        let odd = try WinkProtocol.decoder().decode(Receipt.self, from: JSONSerialization.data(withJSONObject: document))
        #expect(odd.reason == "Why" && odd.code == nil && odd.detail == nil)
    }

    @Test func onlyTheExactCancellationCodeAllowsResuming() throws {
        let folder = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let courier = Courier(folder: folder)
        let id = WinkProtocol.makeID()
        for (code, detail) in [
            ("cancelled", String(repeating: "a", count: 3000)), ("", "cancelled"),
            ("cancelled\nother", "x"), ("cancelled", "branch"), ("agent_stopped", "cancelled"),
        ] {
            let receipt = Receipt(id: id, state: .failed, reason: "Cancelled", code: code, detail: detail)
            #expect(courier.take(.receipts([receipt])))
            #expect(courier.record.wasCancelled(id) == (code == "cancelled"))
            #expect((courier.record.reason(of: id)?.code == "cancelled") == (code == "cancelled"))
        }
    }

    @Test func theReasonIsKeptAsItCameWithItsCode() throws {
        let folder = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let courier = Courier(folder: folder)
        let id = WinkProtocol.makeID()
        #expect(
            courier.take(.receipts([Receipt(id: id, state: .failed, reason: "Its words", code: "agent_stopped", detail: "/tmp/a b.log")]))
        )
        let file = folder.appendingPathComponent(Layout.failed).appendingPathComponent(id)
        #expect(try String(contentsOf: file, encoding: .utf8) == "Its words")
        let reason = courier.record.reason(of: id)
        #expect(reason?.code == "agent_stopped" && reason?.detail == "/tmp/a b.log")
        // The agent's own failure has none, and a newer one leaves no old code behind.
        #expect(courier.take(.receipts([Receipt(id: id, state: .failed, reason: "I could not")])))
        #expect(courier.record.reason(of: id) == nil)
    }

    #if os(iOS)
    @Test func everyCodeIsSaidInWinksLanguage() throws {
        func said(_ code: String?, _ detail: String? = nil) -> String {
            Receipt(id: WinkProtocol.makeID(), state: .failed, reason: "As it came", code: code, detail: detail).said
        }
        for code in Self.codes { #expect(said(code) != "As it came" && !said(code).isEmpty, "\(code)") }
        #expect(Set(Self.codes.map { said($0) }).count == Self.codes.count)
        #expect(said(nil) == "As it came" && said("a_newer_one") == "As it came")
        #expect(said("cancelled", "wink/a") == L("Cancelled.") + " " + L("Its branch \("wink/a") is kept."))
        #expect(said("cancelled", "wink/a, wink/b") == L("Cancelled.") + " " + L("Its branches \("wink/a, wink/b") are kept."))
        #expect(said("agent_stopped", "/tmp/a.log").hasSuffix(L("Its log: \("/tmp/a.log")")))
        #expect(said("agent_stopped", "") == said("agent_stopped"))
    }
    #endif
}
