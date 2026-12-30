#if os(iOS)
import Foundation
import WinkProtocol
import XCTest

@testable import Wink

/// A confirmed discard clears its row while a withdrawal remains in the history.
final class DiscardedMediaTests: XCTestCase {
    @MainActor private func reject(_ id: String, on courier: Courier) throws -> Instruction {
        let document = try XCTUnwrap(courier.record.manifestData(of: id))
        courier.writeRefusal(Refusal.MediaError.invalid.refusal, of: id, sent: document)
        let item = try XCTUnwrap(courier.record.instruction(id))
        XCTAssertTrue(courier.canDiscard(item))
        return item
    }

    @MainActor private func row(_ id: String, in courier: Courier) -> QueueItem? {
        QueueReader(courier: courier, now: Date()).items().first { $0.id == id }
    }

    @MainActor private func remove(_ ids: String..., from courier: Courier) {
        for id in ids {
            courier.record.remove(id, from: .outbox, .madeOffline, .received, .failed, .rejectedMedia, .ended)
        }
    }

    @MainActor func testConfirmedDiscardHidesOnlyTheRefusedCaptureAfterReopening() async throws {
        let courier = Courier(folder: Wink.folder)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        defer { try? FileManager.default.removeItem(at: file) }
        try Data([1, 2, 3]).write(to: file)
        let id = try XCTUnwrap(courier.send(text: "Rejected capture", attachments: [file]))
        let waiting = try XCTUnwrap(courier.send(text: "Waiting", attachments: []))
        let withdrawn = try XCTUnwrap(courier.send(text: "Withdrawn", attachments: []))
        defer { remove(id, waiting, withdrawn, from: courier) }
        courier.withdraw(withdrawn)
        let refused = try reject(id, on: courier)
        let capture = try XCTUnwrap(courier.record.files(of: refused).first)
        XCTAssertNotNil(row(id, in: courier))
        XCTAssertTrue(FileManager.default.fileExists(atPath: capture.path))

        courier.discard(refused)
        XCTAssertFalse(FileManager.default.fileExists(atPath: capture.path))
        XCTAssertNil(row(id, in: courier))
        let reopened = Courier(folder: Wink.folder)
        XCTAssertNil(row(id, in: reopened))
        XCTAssertEqual(row(waiting, in: reopened)?.stage, .toSend)
        XCTAssertEqual(row(withdrawn, in: reopened)?.stage, .withdrawn)
    }

    @MainActor func testDiscardingAVideoReplyPreservesTheTaskAndSibling() async throws {
        let courier = Courier(folder: Wink.folder)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mp4")
        defer { try? FileManager.default.removeItem(at: file) }
        try Data([4, 5, 6]).write(to: file)
        let task = try XCTUnwrap(courier.send(text: "Task", attachments: []))
        XCTAssertTrue(courier.record.add(task, to: .received))
        let sibling = try XCTUnwrap(courier.send(text: "Keep", attachments: [], thread: task))
        let id = try XCTUnwrap(courier.send(text: "Video", attachments: [file], thread: task))
        defer { remove(task, sibling, id, from: courier) }
        _ = try reject(id, on: courier)
        let displayed = try XCTUnwrap(row(id, in: courier)?.instruction)
        XCTAssertEqual(displayed.thread, task)
        XCTAssertTrue(courier.canDiscard(displayed))
        var stale = displayed
        stale.createdAt.addTimeInterval(10)
        XCTAssertFalse(courier.canDiscard(stale))
        stale = displayed
        stale.text = "Changed"
        XCTAssertFalse(courier.canDiscard(stale))

        courier.discard(displayed)
        let reopened = Courier(folder: Wink.folder)
        XCTAssertNil(row(id, in: reopened))
        XCTAssertEqual(row(task, in: reopened)?.stage, .received)
        XCTAssertEqual(row(sibling, in: reopened)?.instruction.thread, task)
        XCTAssertEqual(row(sibling, in: reopened)?.instruction.text, "Keep")
    }

    @MainActor func testPendingReplyCanStillBeDiscardedAfterItsParent() async throws {
        let courier = Courier(folder: Wink.folder)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        defer { try? FileManager.default.removeItem(at: file) }
        try Data([7]).write(to: file)
        let task = try XCTUnwrap(courier.send(text: "Parent", attachments: [file]))
        let id = try XCTUnwrap(courier.send(text: "Pending", attachments: [file], thread: task))
        defer { remove(task, id, from: courier) }
        let parent = try reject(task, on: courier)
        XCTAssertTrue(courier.fail(id))
        courier.discard(parent)
        let reopened = Courier(folder: Wink.folder)
        XCTAssertNotNil(row(task, in: reopened))
        let reply = try XCTUnwrap(row(id, in: reopened)?.instruction)
        XCTAssertTrue(reopened.canDiscard(reply))
        XCTAssertEqual(reopened.record.files(of: reply).count, 1)
        reopened.discard(reply)
        XCTAssertNil(row(id, in: reopened))
        XCTAssertNil(row(task, in: reopened))
    }
}
#endif
