import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

@MainActor struct DoneTitleTests {
    @Test func optionalAndBounded() throws {
        let id = WinkProtocol.makeID()
        let plain = Receipt(id: id, state: .done, reply: "Echo")
        let bytes = try WinkProtocol.encoder().encode(plain)
        #expect(!String(decoding: bytes, as: UTF8.self).contains("\"title\""))
        #expect(try WinkProtocol.decoder().decode(Receipt.self, from: bytes).title == nil)
        #expect(Receipt(id: id, state: .received, title: "Wrong stage").title == nil)
        for t in ["  ", "a\nb", "a\u{202e}b", String(repeating: "a", count: 65)] {
            #expect(Receipt.displayTitle(t) == nil)
        }
        #expect(Receipt.displayTitle("  Menú de ranking  ") == "Menú de ranking")
    }

    @Test func onlyTitleMayHaveTheWrongType() throws {
        let receipt = Receipt(id: WinkProtocol.makeID(), state: .done, at: Date(timeIntervalSince1970: 0), reply: "ok")
        let encoded = try WinkProtocol.encoder().encode(receipt)
        var document = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        document["title"] = 7
        let decoder = WinkProtocol.decoder()
        #expect(try decoder.decode(Receipt.self, from: JSONSerialization.data(withJSONObject: document)) == receipt)
        for key in ["id", "state", "at", "by", "step", "reply", "reason"] {
            var invalid = document
            invalid[key] = 7
            let bytes = try JSONSerialization.data(withJSONObject: invalid)
            #expect(throws: DecodingError.self) { try decoder.decode(Receipt.self, from: bytes) }
        }
    }

    @Test(arguments: [false, true])
    func authenticatedReplySurvivesRestore(previousReceipt: Bool) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let host = try Identity()
        let phone = try Identity()
        let channel = Data(count: 16)
        let state = RelayState(
            origin: "https://relay.example",
            channel: channel,
            kid: phone.keys.kid.relayHex,
            signing: host.keys.signing,
            receiving: host.keys.receiving
        )
        let limit = String(repeating: "🎧", count: 64)
        let labels: [(Any?, String?)] = [
            (nil, nil), (NSNull(), nil), (7, nil), (["text": "label"], nil), (true, nil), (["label"], nil),
            ("", nil), ("   ", nil), ("a\nb", nil), ("a\u{202e}b", nil), (String(repeating: "a", count: 65), nil),
            (limit, limit), ("  Menú de ranking  ", "Menú de ranking"),
        ]
        for (raw, expected) in labels {
            let root = testFolder.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: root) }
            let courier = Courier(folder: root)
            let device = try RelayDevice(folder: root, state: state, identity: phone)
            await device.foreground(false)
            await device.connect { courier.take($0) }
            let id = try #require(courier.send(text: "  Original instruction  ", attachments: []))
            let manifest = courier.record.file(id, in: .outbox).appendingPathComponent(Layout.manifest)
            let original = try Data(contentsOf: manifest)
            if previousReceipt {
                let received = try WinkProtocol.encoder().encode(Receipt(id: id, state: .received))
                let wire = try host.seal(
                    received,
                    kind: .receipt,
                    state: 1,
                    channel: channel,
                    id: WinkProtocol.makeID(at: Date().addingTimeInterval(-2)),
                    about: id,
                    recipients: [phone.keys]
                )
                try await device.keep(wire, number: 1)
                #expect(courier.record.wasReceived(id))
            }
            let reply = "  Exact final answer\n第二行 🎧  "
            let encoded = try WinkProtocol.encoder().encode(Receipt(id: id, state: .done, reply: reply))
            var document = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
            document["title"] = raw
            let wire = try host.seal(
                JSONSerialization.data(withJSONObject: document),
                kind: .receipt,
                state: 2,
                channel: channel,
                id: WinkProtocol.makeID(),
                about: id,
                recipients: [phone.keys]
            )
            let number: UInt64 = previousReceipt ? 2 : 1
            try await device.keep(wire, number: number)
            let restored = try RelayDevice.restore(root, keys: .init(save: { _, _ in }, read: { _ in phone.seeds }))
            let reopened = Courier(folder: root)
            #expect(await restored.state.after == number)
            #expect(await restored.state.seen.count == Int(number))
            #expect(reopened.record.wasReceived(id))
            #expect(reopened.record.contains(id, in: .done))
            #expect(try Data(contentsOf: reopened.record.file(id, in: .done)) == Data(reply.utf8))
            #expect(try Data(contentsOf: manifest) == original)
            #expect(reopened.record.title(of: id) == expected)
        }
    }

    @Test func receiptLabelIsLocalAndReplyRemainsExact() throws {
        let base = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: base) }
        let a = base.appendingPathComponent("a")
        let b = base.appendingPathComponent("b")
        try FileManager.default.createDirectory(at: a, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: b, withIntermediateDirectories: true)
        let id = WinkProtocol.makeID()
        let first = Courier(folder: a)
        let done = Receipt(id: id, state: .done, reply: "Echo 123", title: "Nota de voz · 0:40")
        #expect(first.take(.receipts([done])))
        #expect(Courier(folder: a).record.title(of: id) == done.title)
        #expect(Courier(folder: b).record.title(of: id) == nil)
        let url = a.appendingPathComponent(Layout.done).appendingPathComponent(id)
        #expect(try String(contentsOf: url, encoding: .utf8) == "Echo 123")
        try FileManager.default.removeItem(at: url)
        #expect(first.record.title(of: id) == nil)
    }
}
