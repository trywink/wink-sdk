import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// Captures, videos and voice do not outlive the row that shows them.
@Suite @MainActor struct FinishedMediaTests {
    private let fm = FileManager.default
    private let root = testFolder.appendingPathComponent("finished-" + UUID().uuidString)
    private var queue: URL { root.appendingPathComponent("queue") }

    private func capture() throws -> URL {
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        let image = root.appendingPathComponent("capture.png")
        try Data(repeating: 7, count: 2000).write(to: image)
        return image
    }
    private func hasCapture(_ id: String) -> Bool {
        fm.fileExists(
            atPath: queue.appendingPathComponent(Layout.outbox).appendingPathComponent(id).appendingPathComponent("capture.png").path
        )
    }
    /// The app started again, `days` later.
    private func start(_ transport: TestTransport?, days: Double) async -> Courier {
        let courier = Courier(folder: queue, transport: transport)
        courier.retryNow = { Date().addingTimeInterval(days * 86400) }
        await courier.refresh()
        return courier
    }

    @Test(arguments: [Receipt.State.done, .failed]) func mediaGoesADayAfterTheEnd(_ state: Receipt.State) async throws {
        defer { try? fm.removeItem(at: root) }
        let transport = TestTransport()
        let courier = Courier(folder: queue, transport: transport)
        let id = try #require(courier.send(text: "Over", attachments: [try capture()]))
        await courier.refresh()
        await transport.push(.receipts([Receipt(id: id, state: state, note: "ready")]))
        _ = await start(transport, days: 0.9)
        #expect(hasCapture(id))
        // Unpaired since: it goes all the same.
        let later = await start(nil, days: 1.1)
        #expect(!hasCapture(id))
        #expect(later.record.instruction(id)?.text == "Over")
        #expect(later.history.keys.contains(id))
        // News of it: the queue looks at it again.
        later.take(.receipts([Receipt(id: id, state: .done, note: "again")]))
        #expect(!later.history.keys.contains(id))
    }

    @Test func mediaOfOneWithdrawnOrGivenUpGoesToo() async throws {
        defer { try? fm.removeItem(at: root) }
        let transport = TestTransport()
        let courier = Courier(folder: queue, transport: transport)
        let withdrawn = try #require(courier.send(text: "Withdrawn", attachments: [try capture()]))
        await courier.refresh()
        courier.withdraw(withdrawn)
        await courier.refresh()
        #expect(courier.record.contains(withdrawn, in: .ended))
        let silent = try #require(courier.send(text: "No news", attachments: [try capture()]))
        await courier.refresh()
        await transport.push(.receipts([Receipt(id: silent, state: .working)]))
        _ = await start(transport, days: 1.1)
        #expect(!hasCapture(withdrawn))
        #expect(hasCapture(silent), "discarded for its last day: it can be sent again")
        _ = await start(transport, days: 2.1)
        #expect(!hasCapture(silent))
    }

    @Test func whatMayStillGoKeepsItsMedia() async throws {
        defer { try? fm.removeItem(at: root) }
        let transport = TestTransport()
        let courier = Courier(folder: queue, transport: transport)
        let taken = try #require(courier.send(text: "Taken back", attachments: [try capture()]))
        await courier.refresh()
        await transport.answer(.unreachable)
        let unsent = try #require(courier.send(text: "Unsent", attachments: [try capture()]))
        courier.withdraw(taken)
        await courier.refresh()
        let old = try #require(courier.send(text: "Its id is too old", attachments: [try capture()]))
        courier.record.add(old, to: .tooOld)
        courier.record.add(old, to: .failed)
        #expect(courier.awaitsResend(old))
        for days in [2, 5.0] { _ = await start(transport, days: days) }
        #expect(hasCapture(unsent) && hasCapture(old))
        #expect(courier.record.contains(taken, in: .withdrawn) && hasCapture(taken))
    }

    @Test func draftsNobodyNamesGoAtStart() throws {
        defer { try? fm.removeItem(at: root) }
        try fm.createDirectory(at: queue, withIntermediateDirectories: true)
        let named = RecordingFile.capture(in: queue)
        let orphan = RecordingFile.capture(in: queue)
        let movie = RecordingFile.movie(in: queue)
        let trim = queue.appendingPathComponent("wink-trim-\(UUID().uuidString).mp4")
        let apps = ["wink-capture-mine.png", "photo.png", "wink-video-\(UUID().uuidString).mov"].map(queue.appendingPathComponent)
        for file in [named, orphan, movie, trim] + apps { try Data([1]).write(to: file) }
        let link = RecordingFile.capture(in: queue)
        try fm.createSymbolicLink(at: link, withDestinationURL: apps[1])
        try Data(#"{"text":"half written","attachment":"\#(named.lastPathComponent)"}"#.utf8).write(
            to: queue.appendingPathComponent(".draft.json")
        )

        Courier(folder: queue).clearLeftovers()
        for file in [orphan, movie, trim] { #expect(!fm.fileExists(atPath: file.path)) }
        for file in [named] + apps { #expect(fm.fileExists(atPath: file.path)) }
        let destination = try? fm.destinationOfSymbolicLink(atPath: link.path)
        #expect(destination != nil)
    }
}
