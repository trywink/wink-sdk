#if os(iOS) && targetEnvironment(simulator)
import Foundation
import XCTest

@testable import Wink

/// Documents can stay in the outbox for history after the person takes them out of the public queue.
final class PublicQueueTests: XCTestCase {
    @MainActor private var created: [String] = []

    @MainActor private func task(_ text: String, attachments: [URL] = []) throws -> String {
        let id = try XCTUnwrap(Wink.task(text, attachments: attachments))
        created.append(id)
        return id
    }

    @MainActor private func withLocalQueue(_ body: () throws -> Void) throws {
        let address = Wink.cloudAddress
        Wink.cloudAddress = ""
        defer { Wink.cloudAddress = address }
        defer {
            for id in created {
                Wink.courier.record.remove(id, from: .outbox, .madeOffline, .received, .failed, .rejectedMedia, .ended)
            }
        }
        try body()
    }

    @MainActor func testSendDisappearsDuringUploadAndWhileQueuedInCloud() async throws {
        try withLocalQueue {
            let id = try task("Upload")
            let courier = Wink.courier
            defer {
                courier.handing.remove(id)
                courier.record.remove(id, from: .sent)
            }
            @MainActor func row() throws -> QueueItem { try XCTUnwrap(Wink.items().first { $0.id == id }) }
            XCTAssertTrue(try row().offersSend)
            courier.handing.insert(id)
            XCTAssertFalse(try row().offersSend)
            XCTAssertEqual(try row().activity, .sending)
            courier.handing.remove(id)
            XCTAssertTrue(try row().offersSend)
            let data = try XCTUnwrap(courier.record.manifestData(of: id))
            XCTAssertTrue(courier.record.write(data, of: id, in: .sent))
            XCTAssertFalse(try row().offersSend)
            XCTAssertTrue(try row().isInProgress)
            XCTAssertEqual(try row().deliveryText, L("Queued in Wink Cloud"))
        }
    }

    @MainActor func testDiscardTakesOnlyThatTaskOutOfThePublicQueue() async throws {
        try withLocalQueue {
            let removed = try task("Remove")
            let other = try task("Keep")
            let before = Wink.queue()
            XCTAssertTrue(before.contains { $0.id == removed })
            XCTAssertTrue(before.contains { $0.id == other })
            Wink.discard(removed)
            XCTAssertEqual(Wink.queue(), before.filter { $0.id != removed })
            XCTAssertFalse(Wink.wasReceived(removed))
            XCTAssertEqual(Wink.items().first { $0.id == removed }?.stage, .withdrawn)
        }
    }

    @MainActor func testDiscardedCaptureNoLongerAdvertisesADeletedFile() async throws {
        try withLocalQueue {
            let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
            defer { try? FileManager.default.removeItem(at: file) }
            try Data([1, 2, 3]).write(to: file)
            let id = try task("Rejected", attachments: [file])
            let document = try XCTUnwrap(Wink.courier.record.manifestData(of: id))
            Wink.courier.writeRefusal(Refusal.MediaError.invalid.refusal, of: id, sent: document)
            let item = try XCTUnwrap(Wink.items().first { $0.id == id })
            let copy = try XCTUnwrap(Wink.courier.record.files(of: item.instruction).first)
            XCTAssertTrue(item.offersDiscard)
            XCTAssertTrue(FileManager.default.fileExists(atPath: copy.path))
            XCTAssertEqual(Wink.queue().first { $0.id == id }?.files, [copy.lastPathComponent])

            item.discardRejectedMedia()
            XCTAssertFalse(FileManager.default.fileExists(atPath: copy.path))
            XCTAssertFalse(Wink.items().contains { $0.id == id })
            XCTAssertNil(Wink.queue().first { $0.id == id })
        }
    }

    @MainActor func testReceiptMovesOnlyTheTakenTaskToProcessing() async throws {
        try withLocalQueue {
            let taken = try task("Taken")
            let pending = try task("Pending")
            let before = Wink.queue()
            XCTAssertTrue(Wink.courier.record.add(taken, to: .received))
            XCTAssertEqual(Wink.queue(), before.filter { $0.id != taken })
            XCTAssertTrue(Wink.toProcess().contains { $0.id == taken })
            XCTAssertFalse(Wink.toProcess().contains { $0.id == pending })
        }
    }
}
#endif
