import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor @Test func userTextCountsGraphemesBeforeSendingOrRewriting() throws {
    let path = testFolder.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: path) }
    let queue = Courier(folder: path)
    let full = String(repeating: "👩‍💻", count: 279) + "e\u{301}"
    let over = full + " "
    #expect(UserText.remaining("") == 280)
    for left in [21, 20, 1, 0, -1, -100, -10000] {
        let balance = UserText.balance(String(repeating: "a", count: 280 - left))
        #expect(balance.left == left)
        #expect(!balance.bytes)
    }
    #expect(UserText.remaining(full) == 0)
    #expect(UserText.remaining(over) == -1)
    let boundary = String(repeating: "👨‍👩‍👧‍👦", count: 200)
    let tooManyBytes = boundary + "x"
    #expect(boundary.utf8.count == 5_000)
    #expect(UserText.accepts(boundary))
    #expect(UserText.remaining(tooManyBytes) == 79)
    #expect(UserText.balance(tooManyBytes).left == -1)
    #expect(UserText.balance(tooManyBytes).bytes)
    #expect(!UserText.balance(full).bytes)
    #expect(queue.send(text: tooManyBytes, attachments: []) == nil)
    let id = try #require(queue.send(text: full, attachments: []))
    #expect(!queue.rewrite(id, text: tooManyBytes, replacing: nil))
    #expect(queue.send(text: over, attachments: []) == nil)
    #expect(queue.send(text: over, attachments: [], thread: id) == nil)
    #expect(!queue.rewrite(id, text: over, replacing: nil))
    #expect(queue.record.instruction(id)?.text == full)
    #expect(queue.rewrite(id, text: String(repeating: "a", count: 280), replacing: nil))
}
