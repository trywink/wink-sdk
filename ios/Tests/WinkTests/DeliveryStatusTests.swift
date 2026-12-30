import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

@MainActor struct DeliveryStatusTests {
    private func folder() throws -> URL {
        let path = testFolder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
        return path
    }

    @Test func lampsForReceivedRowsOnly() {
        let since = Date()
        let lights: [ChannelLight] = [
            .red, .orange(since: nil), .orange(since: since), .yellow(reason: "Busy"),
            .green, .waitingForStatus,
        ]
        for light in lights {
            if case .green = light { #expect(!light.showsLamp(for: .received)) } else { #expect(light.showsLamp(for: .received)) }
            for receipt: Receipt.State? in [nil, .working, .done, .failed] {
                #expect(!light.showsLamp(for: receipt))
            }
        }
        let host = HostPresence(connected: false, attendance: .init(at: since, attended: true))
        #expect(ChannelLight(link: Link(reached: true), host: host) == .orange(since: nil))
        #expect(ChannelLight(link: Link(reached: false), host: host) == .red)
    }

    @Test func hostCapabilitiesFollowPairingButMediaControlsStayVisible() throws {
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let courier = Courier(folder: path)
        let none = RelayHandles()
        #expect(courier.capabilities == RelayHandles(captures: false, recordings: false, voice: false))
        #expect(BarMetrics.height == 420)
        for mask in 0..<8 {
            let tools = RelayHandles(captures: mask & 1 != 0, recordings: mask & 2 != 0, voice: mask & 4 != 0)
            var signal = HostPresence(attendance: .init(at: Date(), attended: true))
            signal.handles = tools
            courier.take(.host(signal))
            courier.take(.host(.init(connected: false)))
            #expect(courier.capabilities == tools)
            #expect(BarMetrics.height == 420)
        }
        courier.take(.pairing(.revoked))
        #expect(courier.capabilities == none)
        courier.transport = TestTransport()
        #expect(courier.host.handles == nil)
        #expect(courier.light == .red)
        courier.take(.presence(Presence(agent: "claude", lastSeen: Date(), waiting: true)))
        #expect(courier.capabilities == RelayHandles(captures: true, recordings: true, voice: true))
        courier.take(.pairing(.paired))
        #expect(courier.capabilities == none)
        #expect(courier.light == .red)
    }

    @Test func terminalUploadLimitHasALocalReason() async throws {
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        await transport.answer(.refused(.init(.overCap, code: "over_cap")))
        let id = try #require(courier.send(text: "limit", attachments: []))
        await courier.refresh()
        let file = path.appendingPathComponent(Layout.failed).appendingPathComponent(id)
        let reason = try String(contentsOf: file, encoding: .utf8)
        #expect(reason.contains("Wink Cloud"))
        #expect(!reason.contains("over_cap"))
        #expect(!courier.record.wasReceived(id))
    }

    @Test func aLongMessageIsNotToldToTryASmallerFile() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        var reasons: [String] = []
        for code in ["too_large", "file_too_large"] {
            let path = try folder()
            defer { try? FileManager.default.removeItem(at: path) }
            let transport = TestTransport()
            let courier = Courier(folder: path, transport: transport)
            let id = try #require(courier.send(text: "long", attachments: []))
            await transport.answer(RelayFailure(status: 413, code: code).outcome(isEdit: false, mayHaveArrived: false))
            await courier.refresh()
            reasons.append(try String(contentsOf: path.appendingPathComponent(Layout.failed).appendingPathComponent(id), encoding: .utf8))
        }
        #if os(iOS)
        #expect(reasons == [L("This message is too long to send."), L("The file is too large. Try a smaller attachment.")])
        #else
        #expect(
            reasons == [
                String(localized: "This message is too long to send."),
                String(localized: "The file is too large. Try a smaller attachment."),
            ]
        )
        #endif
    }

    @Test func exhaustedFileBudgetWaitsForManualRetry() async throws {
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        await transport.answer(.refused(.init(.other, code: "file_budget")))
        let id = try #require(courier.send(text: "quota", attachments: []))
        await courier.refresh()
        await courier.refresh()
        let file = path.appendingPathComponent(Layout.failed).appendingPathComponent(id)
        let reason = try String(contentsOf: file, encoding: .utf8)
        #if os(iOS)
        #expect(reason == L("Daily file transfer quota reached. Your attachment is kept."))
        #else
        #expect(reason == String(localized: "Daily file transfer quota reached. Your attachment is kept."))
        #endif
        #expect(await transport.sent.count == 1)
        #expect(courier.retry(id) != nil)
        #expect(courier.retry(id) == nil)
    }

    @Test func everyLimitStillHoldsAVideoAfterRestart() async throws {
        for cap in [SendCap.day, .files, .month, .recordings] {
            let path = try folder()
            defer { try? FileManager.default.removeItem(at: path) }
            let file = path.appendingPathComponent("clip.mp4")
            try Data("movie".utf8).write(to: file)
            let transport = TestTransport()
            let courier = Courier(folder: path, transport: transport)
            let retry = Date(timeIntervalSince1970: Date().timeIntervalSince1970.rounded() + 86400)
            await transport.answer(.refused(.init(.overCap, code: "over_cap", retryAt: retry, cap: cap)))
            let id = try #require(courier.send(text: "Bench", attachments: [file], recording: .init(kind: "screen", duration: 4)))
            await courier.refresh()
            for _ in 0..<2 {
                let restored = Courier(folder: path, transport: transport)
                await restored.refresh()
                #expect(restored.notice(id) == .limit(cap, retryAt: retry))
            }
            #expect(await transport.sent.count == 1)
        }
    }

    #if os(iOS)
    @Test func aPartRefusedByAPauseKeepsItsReason() throws {
        let url = try #require(URL(string: "https://relay.example/part/1"))
        let http = try #require(HTTPURLResponse(url: url, statusCode: 429, httpVersion: nil, headerFields: nil))
        func refusal(_ cap: String) throws -> RelayFailure? {
            let body = try JSONSerialization.data(withJSONObject: ["error": "over_cap", "cap": cap, "retryAt": 1_798_761_600_000])
            do {
                try RelayPartUploader.checkLimit(http, body: body, url: url, origin: "https://relay.example")
                return nil
            } catch let failure as RelayFailure { return failure }
        }
        #expect(try refusal("service_media")?.cap == .serviceMedia)
        #expect(try refusal("weekly_media")?.cap == .weeklyMedia)
        #expect(try refusal("day") == nil)
    }
    #endif

    @Test func relayLimitSurvivesRestartAndReopens() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let response = try #require(
            HTTPURLResponse(
                url: URL(string: "https://relay.example")!,
                statusCode: 429,
                httpVersion: nil,
                headerFields: nil
            )
        )
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let retry = Date(timeIntervalSince1970: Date().timeIntervalSince1970.rounded() + 86400)
        for cap in [SendCap.day, .month, .recordings, .serviceMedia, .serviceTasks] {
            let body = try JSONSerialization.data(withJSONObject: [
                "error": "over_cap", "cap": cap.rawValue,
                "retryAt": retry.timeIntervalSince1970 * 1000,
            ])
            do {
                try RelayFailure.check(response, body)
                Issue.record("429 accepted")
            } catch let failure as RelayFailure {
                await transport.answer(failure.outcome(isEdit: false, mayHaveArrived: false))
            }
            let id = try #require(courier.send(text: cap.rawValue, attachments: []))
            await courier.refresh()
            let restored = Courier(folder: path)
            #expect(restored.notice(id) == .limit(cap, retryAt: retry))
            #expect(restored.notice(id, now: retry) == nil)
            await courier.refresh()
            #expect(await transport.sent.filter { $0.instruction.id == id }.count == 1)
        }
        await transport.answer(.refused(.init(.other, code: "rate_limited", retryAt: retry)))
        let limited = try #require(courier.send(text: "Slow down", attachments: []))
        await courier.refresh()
        #expect(courier.notice(limited) == nil)
        await transport.answer(.refused(.init(.tooManyOpen)))
        let waiting = try #require(courier.send(text: "Queue", attachments: []))
        await courier.refresh()
        #expect(courier.notice(waiting) == .waiting)
    }

    /// The computer is off and the files that wait take all the room: the next one keeps its place and goes by itself.
    @available(iOS 26, macOS 26, *)
    @Test func aFileWaitsForSpaceAndGoesByItself() async throws {
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let clip = path.appendingPathComponent("clip.mp4")
        try Data("clip".utf8).write(to: clip)
        let transport = TestTransport()
        let courier = Courier(folder: path.appendingPathComponent("queue"), transport: transport)
        var now = Date()
        courier.retryNow = { now }
        let full = RelayFailure(status: 429, code: "over_cap", cap: .space)
        await transport.answerNext([full.outcome(isEdit: false, mayHaveArrived: true)])
        let first = try #require(courier.send(text: "Seven", attachments: [clip]))
        await courier.refresh()
        #expect(courier.notice(first) == .waiting)
        // The next one with a file does not ask too; a text does not wait.
        let second = try #require(courier.send(text: "Eight", attachments: [clip]))
        let text = try #require(courier.send(text: "Only words", attachments: []))
        await courier.refresh()
        #expect(await transport.sent.map(\.instruction.id) == [first, text])
        #expect(courier.notice(second) == .waiting && courier.notice(text) == nil)
        // One started again keeps them.
        let restored = Courier(folder: path.appendingPathComponent("queue"), transport: transport)
        restored.retryNow = { now }
        #expect(restored.notice(first) == .waiting)
        now += 31
        await restored.refresh()
        let went = await transport.sent.map(\.instruction.id)
        // Two made in the same second have no order between them.
        #expect(went.count == 4 && Set(went.suffix(2)) == [first, second], "\(went)")
        #expect(restored.notice(first) == nil && restored.notice(second) == nil)
    }

    /// The one that asked for room is cancelled: those behind it go once its time comes, with nobody to open the way.
    @available(iOS 26, macOS 26, *)
    @Test func theNextFileGoesAtItsTimeWithoutTheOneThatAsked() async throws {
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let clip = path.appendingPathComponent("clip.mp4")
        try Data("clip".utf8).write(to: clip)
        let transport = TestTransport()
        let courier = Courier(folder: path.appendingPathComponent("queue"), transport: transport)
        var now = Date()
        courier.retryNow = { now }
        let full = RelayFailure(status: 429, code: "over_cap", cap: .space)
        await transport.answerNext([full.outcome(isEdit: false, mayHaveArrived: true)])
        let first = try #require(courier.send(text: "Seven", attachments: [clip]))
        await courier.refresh()
        let second = try #require(courier.send(text: "Eight", attachments: [clip]))
        courier.cancel(try #require(courier.record.instruction(first)))
        now += 29
        await courier.refresh()
        #expect(await transport.sent.map(\.instruction.id) == [first] && courier.notice(second) == .waiting)
        now += 2
        await courier.refresh()
        #expect(await transport.sent.map(\.instruction.id) == [first, second] && courier.notice(second) == nil)
    }

    @Test func aClockCorrectionAlsoReopensAnEditAtRelayTime() async throws {
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let id = try #require(courier.send(text: "First", attachments: []))
        await courier.refresh()
        #expect(courier.rewrite(id, text: "Edited", replacing: nil))
        let retry = Date(timeIntervalSince1970: Date().timeIntervalSince1970.rounded() + 300)
        await transport.answerNext([.refused(.init(.overCap, code: "over_cap", retryAt: retry, cap: .recordings))])
        await courier.refresh()
        #expect(courier.notice(id) == .limit(.recordings, retryAt: retry))
        await courier.refresh()
        #expect(await transport.edits.count == 1)
        // Another send discovers that the relay's clock is fifteen minutes ahead.
        await transport.answerNext([.newID(clockOffset: 900)])
        _ = try #require(courier.send(text: "Another", attachments: []))
        await courier.refresh()
        await courier.refresh()
        #expect(courier.clockOffset == 900)
        #expect(courier.notice(id) == nil)
        #expect(await transport.edits.map(\.instruction.id) == [id, id])
    }

    @Test func expiryIncludesPendingMessagesAndRespectsSteps() async throws {
        let path = try folder()
        defer { try? FileManager.default.removeItem(at: path) }
        let transport = TestTransport()
        let courier = Courier(folder: path, transport: transport)
        let root = try #require(courier.send(text: "Missing", attachments: []))
        let working = try #require(courier.send(text: "Has a step", attachments: []))
        await courier.refresh()
        let child = try #require(courier.send(text: "Follow-up", attachments: [], thread: root))
        await courier.refresh()
        for id in [root, working] {
            try Data("2020-01-01T00:00:00Z".utf8).write(to: courier.record.file(id, in: .expiry))
        }
        let step = ThreadEntry(id: WinkProtocol.makeID(), thread: working, at: Date(), kind: .step, text: "On it", about: working)
        courier.take(.entries([step]))
        courier.take(.receipts([Receipt(id: working, state: .received)]))
        await courier.refresh()
        let restored = Courier(folder: path)
        #expect(restored.notice(root) == .expired)
        #expect(restored.notice(child) == .expired)
        #expect(restored.notice(working) == nil)
        #expect(restored.record.contains(working, in: .working))
        #expect(!restored.record.contains(working, in: .failed))
        #expect(restored.send(text: "Orphan", attachments: [], thread: root) == nil)
    }
}
