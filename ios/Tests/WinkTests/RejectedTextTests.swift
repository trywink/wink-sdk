import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor struct RejectedTextTests {
    private let fm = FileManager.default
    private let folder = testFolder.appendingPathComponent(UUID().uuidString)

    private func refuseLongDraft(
        code: String?,
        text: String = String(repeating: "x", count: 281)
    ) async throws -> (Courier, Instruction, Instruction) {
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        let queue = Courier(folder: folder)
        let note = folder.appendingPathComponent("voice.m4a")
        try Data([2]).write(to: note)
        let root = try #require(queue.send(text: "root", attachments: []))
        let child = try #require(queue.send(text: "child", attachments: [note], thread: root))
        var previous = try #require(queue.record.instruction(root))
        previous.text = text
        let path = folder.appendingPathComponent(Layout.outbox).appendingPathComponent(root).appendingPathComponent(Layout.manifest)
        try WinkProtocol.encoder().encode(previous).write(to: path)
        let server = TestTransport()
        await server.answer(.refused(.init(.cannotSeal, code: code)))
        queue.transport = server
        for _ in 0..<4 { await queue.refresh() }
        let restarted = Courier(folder: folder, transport: server)
        for _ in 0..<4 { await restarted.refresh() }
        let parent = try #require(restarted.record.instruction(root))
        let reply = try #require(restarted.record.instruction(child))
        return (restarted, parent, reply)
    }

    @Test func rejectedLongGraphemesShowByteLimit() async throws {
        defer { try? fm.removeItem(at: folder) }
        let text = String(repeating: "👨‍👩‍👧‍👦", count: 201)
        let (_, parent, _) = try await refuseLongDraft(code: "text_too_long", text: text)
        let path = folder.appendingPathComponent(Layout.failed).appendingPathComponent(parent.id)
        let reason = try String(contentsOf: path, encoding: .utf8)
        #expect(reason.filter(\.isNumber) == String(UserText.byteLimit))
    }

    @Test func refusedTextAndDependentCanBeDiscardedSeparately() async throws {
        defer { try? fm.removeItem(at: folder) }
        let (queue, parent, reply) = try await refuseLongDraft(code: "text_too_long")
        let path = folder.appendingPathComponent(Layout.failed).appendingPathComponent(parent.id)
        let reason = try String(contentsOf: path, encoding: .utf8)
        #expect(reason.contains("280"))
        #expect(!queue.canSendAgain(parent))
        #expect(queue.retry(parent.id) == nil)
        #expect(queue.canDiscard(parent))
        #expect(!queue.canSendAgain(reply))
        #expect(queue.canDiscard(reply))
        let file = try #require(queue.record.files(of: reply).first)
        queue.discard(parent)
        let reopened = Courier(folder: folder)
        #expect(!reopened.canDiscard(parent))
        #expect(reopened.canDiscard(reply))
        #expect(try Data(contentsOf: file) == Data([2]))
        reopened.discard(reply)
        #expect(!fm.fileExists(atPath: file.path))
    }

    @Test func genericSealingFailureDoesNotAuthorizeDiscard() async throws {
        defer { try? fm.removeItem(at: folder) }
        let (queue, parent, reply) = try await refuseLongDraft(code: nil)
        #expect(!queue.canDiscard(parent))
        #expect(!queue.canDiscard(reply))
    }

    @Test func correctedTextClearsOnlyItsRefusal() async throws {
        defer { try? fm.removeItem(at: folder) }
        let (queue, parent, _) = try await refuseLongDraft(code: "text_too_long")
        #expect(queue.rewrite(parent.id, text: "short", replacing: nil))
        let current = try #require(queue.record.instruction(parent.id))
        #expect(!queue.canDiscard(current))
        #expect(queue.canSendAgain(current))
    }
}
