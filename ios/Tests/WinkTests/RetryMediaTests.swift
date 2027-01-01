import Foundation
import Testing
import WinkProtocol

@testable import Wink

@MainActor struct RetryMediaTests {
    func setup() throws -> (URL, Courier, String) {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        let courier = Courier(folder: path)
        let url = path.appendingPathComponent("clip.mp4")
        try Data([1, 2, 3, 4]).write(to: url)
        let id = try #require(courier.send(text: "Bench", attachments: [url], recording: .init(kind: "screen", duration: 4)))
        return (path, courier, id)
    }

    @Test func retryHasOriginalAndSurvivesSecondTapAndReopen() throws {
        let (path, c, id) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        #expect(c.retry(id) == nil)
        c.take(.receipts([Receipt(id: id, state: .failed)]))
        let new = try #require(c.retry(id))
        #expect(new != id)
        #expect(c.retry(id) == nil)
        let restored = Courier(folder: path)
        #expect(restored.retry(id) == nil)
        let item = try #require(restored.record.instruction(new))
        #expect(item.text == "Bench")
        #expect(item.retryOf == id)
        #expect(item.recording?.duration == 4)
        let copy = try #require(restored.record.files(of: item).first)
        #expect(try Data(contentsOf: copy) == Data([1, 2, 3, 4]))
    }

    @Test func retryRejectsLinkedInstructionFolder() throws {
        let (path, c, id) = try setup()
        let files = FileManager.default
        defer { try? files.removeItem(at: path) }
        c.take(.receipts([Receipt(id: id, state: .failed)]))
        let item = try #require(c.record.instruction(id))
        #expect(c.canSendAgain(item))
        let box = c.record.box(of: id)
        let moved = path.appendingPathComponent("moved")
        try files.moveItem(at: box, to: moved)
        try files.createSymbolicLink(at: box, withDestinationURL: moved)
        #expect(c.record.instruction(id) == nil)
        #expect(!c.canSendAgain(item))
        #expect(c.retry(id) == nil)
    }

    @Test func partialAndMissingAttachmentsNeverBecomeTextOnly() throws {
        let (path, c, id) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        c.take(.receipts([Receipt(id: id, state: .failed)]))
        let original = try #require(c.record.instruction(id))
        let url = try #require(c.record.files(of: original).first)
        try Data([1]).write(to: url)
        #expect(!c.canSendAgain(original))
        #expect(c.retry(id) == nil)
        try FileManager.default.removeItem(at: url)
        #expect(c.retry(id) == nil)
    }

    @Test func lateSuccessAndExpiryBlockRetry() throws {
        let (path, c, id) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        c.take(.receipts([Receipt(id: id, state: .failed)]))
        let marker = path.appendingPathComponent(".expired")
        try FileManager.default.createDirectory(at: marker, withIntermediateDirectories: true)
        try Data().write(to: marker.appendingPathComponent(id))
        #expect(c.retry(id) == nil)
        try FileManager.default.removeItem(at: marker.appendingPathComponent(id))
        c.take(.receipts([Receipt(id: id, state: .done)]))
        #expect(c.retry(id) == nil)
    }
}

extension RetryMediaTests {
    @Test(arguments: [true, false])
    func retryDuringWithdrawalAcrossRestart(taken: Bool) async throws {
        let (path, first, original) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        let offline = TestTransport()
        await offline.answer(.unreachable)
        await offline.answerNext([.refused(.init(.other, code: "file_budget"))])
        first.transport = offline
        await first.refresh()
        let attempt = try #require(first.retry(original))
        await first.refresh()
        first.withdraw(attempt)
        await first.refresh()
        #expect(first.record.contains(attempt, in: .withdrawn))
        #expect(first.record.instruction(attempt) == nil)
        #expect(first.retry(original) == nil)
        first.transport = nil

        let next = TestTransport()
        let restored = Courier(folder: path, transport: next)
        let source = try #require(restored.record.instruction(original))
        #expect(restored.retries(in: [source])?[original] == attempt)
        #expect(restored.retry(original) == nil)
        await next.answerNext([taken ? .taken : .accepted()])
        await restored.refresh()
        await restored.refresh()
        #expect(!restored.record.contains(attempt, in: .withdrawn))
        if taken {
            #expect(restored.record.contains(attempt, in: .sent))
            #expect(restored.retry(original) == nil)
            #expect(await next.sent.map(\.instruction.effectiveKind) == [.cancellation])
        } else {
            #expect(restored.record.contains(attempt, in: .ended))
            #expect(await next.sent.isEmpty)
            let replacement = try #require(restored.retry(original))
            #expect(restored.retry(original) == nil)
            await restored.refresh()
            #expect(await next.sent.map(\.instruction.id) == [replacement])
        }
        let attempts = await offline.sent.filter { $0.instruction.retryOf == original }
        #expect(Set(attempts.map(\.instruction.id)) == [attempt])
        #expect(attempts.allSatisfy { $0.files["clip.mp4"] == Data([1, 2, 3, 4]) })
    }

    @Test func retryLocalVideoOnlyWhenItsNewParentIsAccepted() async throws {
        let (path, first, root) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        await transport.answer(.refused(.init(.other, code: "file_budget")))
        first.transport = transport
        await first.refresh()
        let file = path.appendingPathComponent("clip.mp4")
        let view = Instruction.View(width: 300, height: 600, scale: 2)
        let recording = Instruction.Recording(kind: "screen", duration: 3)
        let question = WinkProtocol.makeID()
        let video = try #require(
            first.send(
                text: "Caption",
                attachments: [file],
                view: view,
                recording: recording,
                thread: root,
                answers: question,
                option: 2
            )
        )
        let other = try #require(first.send(text: "Other", attachments: [], thread: root))
        await first.refresh()
        #expect(first.record.contains(video, in: .failed))
        #expect(first.retry(video) == nil)
        let rejectedAgain = try #require(first.retry(root))
        await first.refresh()
        first.transport = nil
        let accepted = try #require(first.retry(rejectedAgain))
        #expect(first.retry(video) == nil)
        let original = try #require(first.record.instruction(video))
        let links = try #require(first.retries(in: [rejectedAgain, accepted].compactMap { first.record.instruction($0) }))
        #expect(first.conversation(of: original, after: links) == accepted)
        #expect(!first.canFollow(accepted))

        await transport.answer(.accepted())
        let restored = Courier(folder: path, transport: transport)
        await restored.refresh()
        #expect(restored.canFollow(accepted))
        #expect(await transport.sent.allSatisfy { $0.instruction.thread == nil })
        let retry = try #require(restored.retry(video))
        #expect(restored.retry(video) == nil)
        await restored.refresh()
        let messages = await transport.sent.filter { $0.instruction.thread != nil }
        try #require(messages.count == 1)
        let message = messages[0]
        #expect(message.instruction.id == retry)
        #expect(message.instruction.retryOf == video)
        #expect(message.instruction.thread == accepted)
        #expect(message.instruction.text == "Caption")
        #expect(message.instruction.recording == recording)
        #expect(message.instruction.view == view)
        #expect(message.instruction.answers == question)
        #expect(message.instruction.option == 2)
        #expect(message.files == ["clip.mp4": Data([1, 2, 3, 4])])
        #expect(restored.record.instruction(video) == original)
        #expect(restored.record.contains(other, in: .failed))
    }

    @Test func retryDeliveredVideoKeepsItsAcceptedThread() async throws {
        let (path, courier, root) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        courier.transport = transport
        await courier.refresh()
        let video = try #require(courier.send(text: "Reply", attachments: [path.appendingPathComponent("clip.mp4")], thread: root))
        await courier.refresh()
        courier.take(.receipts([Receipt(id: root, state: .failed), Receipt(id: video, state: .failed)]))
        let replacement = try #require(courier.retry(root))
        await courier.refresh()
        let old = try #require(courier.record.instruction(video))
        #expect(courier.conversation(of: old, after: [root: replacement]) == root)
        let retry = try #require(courier.retry(video))
        #expect(courier.record.instruction(retry)?.thread == root)
        await courier.refresh()
        #expect(await transport.sent.filter { $0.instruction.retryOf == video }.map(\.instruction.thread) == [root])
    }
}

extension RetryMediaTests {
    @Test func rejectedCopyCanOnlyBeDiscardedOrReplaced() async throws {
        for error in [Refusal.MediaError.size, .duration, .invalid] {
            let (path, courier, id) = try setup()
            defer { try? FileManager.default.removeItem(at: path) }
            let transport = TestTransport()
            await transport.answer(.refused(error.refusal))
            courier.transport = transport
            await courier.refresh()
            await courier.refresh()
            let restored = Courier(folder: path, transport: transport)
            await restored.refresh()
            #expect(await transport.started == [id])
            let item = try #require(restored.record.instruction(id))
            let copy = try #require(restored.record.files(of: item).first)
            #expect(restored.canDiscard(item))
            #expect(!restored.canSendAgain(item))
            #expect(restored.retry(id) == nil)
            #expect(restored.send(text: "reply", attachments: [], thread: id) == nil)
            let reason = try String(contentsOf: restored.record.file(id, in: .failed), encoding: .utf8)
            #expect(!reason.isEmpty && !reason.contains(error.rawValue))
            if error == .duration { #expect(reason.contains("45") && reason.contains("60")) }
            #expect(try Data(contentsOf: copy) == Data([1, 2, 3, 4]))
            restored.discard(item)
            restored.discard(item)
            #expect(restored.record.contains(id, in: .ended))
            #expect(!FileManager.default.fileExists(atPath: copy.path))
            #expect(try Data(contentsOf: path.appendingPathComponent("clip.mp4")) == Data([1, 2, 3, 4]))
            await restored.refresh()
            #expect(await transport.withdrawals.isEmpty)
        }
    }

    @Test func replacingRejectedMediaAllowsANewAttempt() async throws {
        let (path, courier, id) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        await transport.answer(.refused(Refusal.MediaError.size.refusal))
        courier.transport = transport
        await courier.refresh()
        let old = try #require(courier.record.instruction(id))
        #expect(courier.rewrite(id, text: "caption only", replacing: nil))
        #expect(courier.retry(id) == nil)
        let replacement = path.appendingPathComponent("new.png")
        try Data([8]).write(to: replacement)
        #expect(courier.rewrite(id, text: "replacement", replacing: .init(file: replacement)))
        courier.discard(old)
        #expect(!courier.record.contains(id, in: .ended))
        await transport.answer(.accepted())
        let retry = try #require(courier.retry(id))
        await courier.refresh()
        #expect(await transport.started == [id, retry])
        #expect(await transport.sent.last?.files == ["new.png": Data([8])])
    }

    @Test func lateReceiptAndPreviouslySentEditNeverAllowLocalDiscard() async throws {
        let (path, courier, id) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        await transport.answer(.refused(Refusal.MediaError.duration.refusal))
        courier.transport = transport
        await courier.refresh()
        let item = try #require(courier.record.instruction(id))
        #expect(courier.canDiscard(item))
        #expect(courier.take(.receipts([Receipt(id: id, state: .received)])))
        courier.discard(item)
        #expect(!courier.record.contains(id, in: .ended))
        #expect(!courier.record.contains(id, in: .failed))
        #expect(courier.record.files(of: item).count == 1)
        await transport.answer(.accepted())
        let prior = try #require(courier.send(text: "keep", attachments: []))
        await courier.refresh()
        await transport.answer(.refused(Refusal.MediaError.invalid.refusal))
        #expect(courier.rewrite(prior, text: "replace", replacing: .init(file: path.appendingPathComponent("clip.mp4"))))
        await courier.refresh()
        let restored = try #require(courier.record.instruction(prior))
        #expect(restored.text == "keep")
        #expect(courier.record.contains(prior, in: .editFailed))
        #expect(!courier.canDiscard(restored))
        #expect(!courier.record.contains(prior, in: .failed))
    }
}

extension RetryMediaTests {
    @Test(arguments: [true, false])
    func eachBlockedReplyCanBeDiscardedAfterRestart(retried: Bool) async throws {
        let (path, queue, first) = try setup()
        let fm = FileManager.default
        defer { try? fm.removeItem(at: path) }
        let note = path.appendingPathComponent("voice.m4a")
        try Data([7]).write(to: note)
        let child = try #require(queue.send(text: "reply", attachments: [note], thread: first))
        let second = try #require(queue.send(text: "another reply", attachments: [note], thread: first))
        let transport = TestTransport()
        let rejected = Outcome.refused(Refusal.MediaError.size.refusal)
        await transport.answer(retried ? .refused(.init(.other, code: "file_budget")) : rejected)
        queue.transport = transport
        for _ in 0..<3 { await queue.refresh() }
        let initial = try #require(queue.record.instruction(first))
        let reply = try #require(queue.record.instruction(child))
        var root = initial
        var projected = reply
        if retried {
            #expect(!queue.canDiscard(reply))
            await transport.answer(rejected)
            let next = try #require(queue.retry(first))
            for _ in 0..<3 { await queue.refresh() }
            root = try #require(queue.record.instruction(next))
            let links = try #require(queue.retries(in: [initial, root, reply]))
            projected.thread = queue.conversation(of: reply, after: links)
            #expect(projected.thread == next)
            #expect(!queue.canDiscard(reply))
        }
        #expect(queue.canDiscard(root))
        #expect(queue.canDiscard(projected))
        #expect(!queue.canSendAgain(projected))
        queue.discard(projected)
        #expect(queue.record.contains(child, in: .ended))
        #expect(queue.record.files(of: reply).isEmpty)
        queue.discard(root)
        queue.transport = nil
        let restored = Courier(folder: path, transport: transport)
        for _ in 0..<3 { await restored.refresh() }
        let remaining = try #require(restored.record.instruction(second))
        #expect(restored.canDiscard(remaining))
        #expect(!restored.canSendAgain(remaining))
        #expect(!restored.canSendAgain(initial))
        #expect(restored.retry(initial.id) == nil)
        #expect(restored.retry(remaining.id) == nil)
        #expect(await transport.started == (retried ? [first, root.id] : [first]))
        #expect(try Data(contentsOf: #require(restored.record.files(of: remaining).first)) == Data([7]))
        await transport.answer(.accepted())
        let other = try #require(restored.send(text: "unrelated", attachments: [note]))
        await restored.refresh()
        restored.discard(remaining)
        #expect(restored.record.contains(second, in: .ended))
        #expect(restored.record.files(of: remaining).isEmpty)
        #expect(try Data(contentsOf: note) == Data([7]))
        let unrelated = try #require(restored.record.instruction(other))
        #expect(try Data(contentsOf: #require(restored.record.files(of: unrelated).first)) == Data([7]))
        #expect(!restored.canDiscard(unrelated))
        #expect(await transport.withdrawals.isEmpty)
    }

    @Test func rejectionOfAnEditedRetryLeavesEarlierDifferentFilesUntouched() async throws {
        let (path, queue, id) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        await transport.answer(.refused(.init(.other, code: "file_budget")))
        queue.transport = transport
        await queue.refresh()
        queue.transport = nil
        let retry = try #require(queue.retry(id))
        let other = path.appendingPathComponent("other.png")
        try Data([8]).write(to: other)
        #expect(queue.rewrite(retry, text: "different", replacing: .init(file: other)))
        await transport.answer(.refused(Refusal.MediaError.invalid.refusal))
        queue.transport = transport
        await queue.refresh()
        let newer = try #require(queue.record.instruction(retry))
        let earlier = try #require(queue.record.instruction(id))
        #expect(queue.canDiscard(newer))
        queue.discard(newer)
        #expect(queue.canSendAgain(earlier))
        #expect(!queue.canDiscard(earlier))
        #expect(try Data(contentsOf: #require(queue.record.files(of: earlier).first)) == Data([1, 2, 3, 4]))
    }
}

extension RetryMediaTests {
    @Test func pendingReplyFollowsTheAcceptedReplacementInsteadOfDiscarding() async throws {
        let (path, queue, id) = try setup()
        defer { try? FileManager.default.removeItem(at: path) }
        let note = path.appendingPathComponent("voice.m4a")
        try Data([2]).write(to: note)
        let child = try #require(queue.send(text: "reply", attachments: [note], thread: id))
        let transport = TestTransport()
        await transport.answer(.refused(.init(.other, code: "file_budget")))
        queue.transport = transport
        for _ in 0..<3 { await queue.refresh() }
        await transport.answer(.refused(Refusal.MediaError.size.refusal))
        let next = try #require(queue.retry(id))
        for _ in 0..<3 { await queue.refresh() }
        var projected = try #require(queue.record.instruction(child))
        projected.thread = next
        #expect(queue.canDiscard(projected))
        let replacement = path.appendingPathComponent("other.png")
        try Data([3]).write(to: replacement)
        #expect(queue.rewrite(next, text: "different", replacing: .init(file: replacement)))
        await transport.answer(.accepted())
        let last = try #require(queue.retry(next))
        for _ in 0..<3 { await queue.refresh() }
        queue.discard(projected)
        #expect(!queue.record.contains(child, in: .ended))
        #expect(queue.record.files(of: projected).count == 1)
        let retried = try #require(queue.retry(child))
        await queue.refresh()
        #expect(queue.record.instruction(retried)?.thread == last)
        #expect(await transport.sent.last?.files == ["voice.m4a": Data([2])])
    }
}
