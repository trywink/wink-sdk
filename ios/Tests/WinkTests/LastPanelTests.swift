// swift-format-ignore-file: NeverForceUnwrap

import Foundation
import Synchronization
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

#if os(iOS)
import SwiftUI
import UIKit
#endif

/// Connections and the Inbox show what was last confirmed until the network answers again.
@Suite(.serialized, .sharesWink) @MainActor final class LastPanelTests {
    private let folder = testFolder.appendingPathComponent(UUID().uuidString)
    init() throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    deinit { try? FileManager.default.removeItem(at: folder) }

    private func usage() throws -> WeeklyUsage {
        let answer =
            #"{"media":37,"mediaLimit":135,"messages":12,"limit":200,"resetAt":\#(Int(Date().timeIntervalSince1970 + 86400) * 1000)}"#
        return try #require(WeeklyUsage(try RelayAnswer.decode(RelayAnswer.Usage.self, from: Data(answer.utf8))))
    }

    @available(macOS 26, iOS 26, *)
    private func device(origin: String = "https://down.invalid", session: URLSession = RelayDevice.makeSession()) throws -> RelayDevice {
        let phone = try Identity()
        let mac = try Identity()
        let state = RelayState(
            origin: origin,
            channel: Data(count: 16),
            kid: phone.keys.kid.relayHex,
            signing: mac.keys.signing,
            receiving: mac.keys.receiving,
            confirmedForUI: true
        )
        return try RelayDevice(folder: folder, state: state, identity: phone, session: session)
    }

    @Test func thePeersAreTheLastOnesWhileItIsAskedAgain() {
        let now = Date()
        let status = WinkConnectionStatus(channel: "abcd", matches: true, pairing: .paired, reached: false, host: .init(), now: now)
        #expect(status.peers(held: nil) == (.unknown, .unknown))
        #expect(status.peers(held: LastLight(light: .green, device: nil, agent: "Codex")) == (.verified, .attending("Codex")))
        #expect(status.peers(held: LastLight(light: .echo, device: nil)) == (.verified, .echo))
        #expect(status.peers(held: LastLight(light: .yellow(reason: "Busy"), device: nil)) == (.verified, .nobody))
        #expect(status.peers(held: LastLight(light: .orange(since: now), device: nil)) == (.disconnected, .unknown))
        let host = HostPresence(
            connected: true,
            since: now.addingTimeInterval(-10),
            attendance: .init(at: now, agent: "Codex", attended: true, heard: now)
        )
        let sure = WinkConnectionStatus(channel: "abcd", matches: true, pairing: .paired, reached: true, host: host, now: now)
        #expect(sure.peers(held: nil) == (.verified, .attending("Codex")))
    }

    @Test func whatIsLeftGoesWhenRevokedAndPastItsReset() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try device()
        let usage = try usage()
        let courier = Courier(folder: folder)
        courier.transport = device
        courier.take(.pairing(.paired))
        courier.remember { $0.usage = usage }
        #expect(courier.weekLeft(heard: nil)?.remainingPercent == "85%" && courier.weekLeft(heard: usage) == usage)
        #expect(courier.weekLeft(heard: nil, now: usage.resetAt) == nil && courier.weekLeft(heard: usage, now: usage.resetAt) == nil)
        courier.take(.pairing(.revoked))
        #expect(courier.weekLeft(heard: nil) == nil && courier.weekLeft(heard: usage) == nil)
    }

    @Test func restoringAndResumingWithOnlyHistoryOrDraftsIsLocal() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        let courier = Courier(folder: folder)
        let id = try #require(courier.send(text: "completed", attachments: []))
        #expect(courier.record.add(id, to: .done))
        try Data("draft".utf8).write(to: folder.appendingPathComponent(Courier.draftFile))
        PanelAnswers.clear(session)
        courier.transport = relay
        for _ in 0..<3 {
            await courier.setDeliveryActive(true)
            await courier.refresh()
            await courier.setDeliveryActive(false)
        }
        #expect(PanelAnswers.requests(in: session).isEmpty)
        #expect(await relay.socket == nil)
        #expect(courier.shownLight() != .green)
    }

    @Test func twoPanelsShareOneExplicitRefreshAndGoBackToRest() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        PanelAnswers.device.withLock { $0 = relay.diagnosticID }
        PanelAnswers.clear(session)
        let courier = Courier(folder: folder, transport: relay)
        await courier.refresh()
        #expect(courier.resting)
        async let first: Void = relay.snapshot()
        async let second: Void = relay.snapshot()
        _ = try await (first, second)
        #expect(PanelAnswers.requests(in: session) == ["session", "session", "usage", "envelopes"])
        #expect(courier.resting && courier.knownPanel?.checked != nil)
        #expect(courier.knownPanel?.usage?.remainingPercent == "85%")
        #expect(courier.knownPanel?.aliases?.device.alias == "Old")
        #expect(await relay.socket == nil)
        await relay.foreground(false)
        await relay.foreground(true, resume: false)
        await courier.refresh()
        #expect(courier.resting && courier.link == nil)
        #expect(PanelAnswers.requests(in: session).count == 4)
    }

    @Test func aManualCheckDrainsTheCursorEvenWithAnOpenSilentSocket() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        PanelAnswers.device.withLock { $0 = relay.diagnosticID }
        PanelAnswers.clear(session)
        await relay.observe({ _ in true }, deliveryFinished: { true })
        _ = await relay.silentSocket()
        try await relay.snapshot()
        #expect(PanelAnswers.requests(in: session) == ["session", "session", "usage", "envelopes"])
        #expect(await relay.socket == nil)
        #expect(await relay.syncDeadline == nil)
        #expect(await relay.resting)
    }

    @Test func aSyncDeadlineIsRenewedByProgressAndEndsOnSyncOrTimeout() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        let socket = await relay.silentSocket()
        let opening = try #require(await relay.syncDeadline)
        await relay.watchSync(on: socket)
        let progress = try #require(await relay.syncDeadline)
        #expect(opening.isCancelled && !progress.isCancelled)
        try await relay.take(.string(#"{"t":"synced"}"#), from: socket)
        #expect(progress.isCancelled)
        #expect(await relay.syncDeadline == nil)
        #expect(await relay.socket === socket)
        await relay.closeSocket()
        let next = await relay.silentSocket()
        await relay.watchSync(on: next, timeout: .zero)
        await relay.syncDeadline?.value
        #expect(await relay.socket == nil)
        #expect(await relay.syncDeadline == nil)
        #expect(await relay.retryWake != nil)
        await relay.foreground(false)
    }

    @Test func suspendedDevicesWaitEvenAfterForegrounding() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        let courier = Courier(folder: folder, transport: relay)
        PanelAnswers.clear(session)
        await courier.refresh()
        let deadline = Date().addingTimeInterval(60)
        await relay.block(for: "suspended", until: deadline)
        await relay.foreground(false)
        await relay.foreground(true)
        // The backoff on a manual check can expire while this test is running. Exercise only automatic work.
        #expect(await !relay.refresh())
        await #expect(throws: RelayFailure.self) { try await relay.authorize() }
        #expect(courier.blockedUntil == deadline && courier.resting)
        #expect(PanelAnswers.requests(in: session).isEmpty)
        #expect(await relay.socket == nil)
    }

    @Test func aSuspensionClosePreservesThePairingAndStopsEveryAutomaticAttempt() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        let courier = Courier(folder: folder, transport: relay)
        PanelAnswers.device.withLock { $0 = relay.diagnosticID }
        PanelAnswers.clear(session)
        await relay.observe { courier.take($0) }
        try await relay.authorize()
        let deadline = Int64(Date().timeIntervalSince1970 + 43_200) * 1000
        let until = Date(timeIntervalSince1970: Double(deadline) / 1000)
        await relay.socketEnded(code: 1008, reason: Data("suspended \(deadline)".utf8), status: nil)
        try #require(courier.blockedUntil == until)
        #expect(courier.resting && courier.pairing == .paired)
        #expect(await relay.token == nil)
        #expect(await relay.retryWake == nil)
        await relay.foreground(false)
        await relay.foreground(true)
        #expect(await !relay.refresh())
        #expect(await relay.socket == nil)
        #expect(PanelAnswers.requests(in: session) == ["session", "session"])
        // The user checks after the administrator has lifted the suspension early.
        await relay.allowNextSnapshot()
        try await relay.snapshot()
        #expect(courier.blockedUntil == nil && courier.pairing == .paired)
        #expect(courier.resting && courier.knownPanel?.checked != nil)
        #expect(PanelAnswers.requests(in: session) == ["session", "session", "session", "session", "usage", "envelopes"])
        #expect(await relay.socket == nil)
    }

    @Test func onlyAnExplicitRefreshCanConfirmManualReadmission() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer {
            PanelAnswers.denySession.withLock { $0 = false }
            session.cancelAll()
        }
        let relay = try device(session: session)
        let courier = Courier(folder: folder, transport: relay)
        PanelAnswers.device.withLock { $0 = relay.diagnosticID }
        PanelAnswers.clear(session)
        await courier.refresh()
        await relay.block(for: "inactive", until: nil)
        await relay.foreground(false)
        await relay.foreground(true)
        #expect(await !relay.refresh())
        #expect(PanelAnswers.requests(in: session).isEmpty)
        PanelAnswers.denySession.withLock { $0 = true }
        await #expect(throws: RelayFailure.self) { try await relay.snapshot() }
        #expect(PanelAnswers.requests(in: session) == ["session", "session"])
        #expect(courier.blockedUntil == .distantFuture && courier.resting)
        #expect(await relay.token == nil)
        PanelAnswers.denySession.withLock { $0 = false }
        await relay.allowNextSnapshot()
        try await relay.snapshot()
        #expect(courier.blockedUntil == nil && courier.resting)
        #expect(PanelAnswers.requests(in: session) == ["session", "session", "session", "session", "usage", "envelopes"])
        #expect(await relay.socket == nil)
    }

    @Test func onlyTheRelaysAccessReasonsCanBlockASocket() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let relay = try device()
        await relay.idle()
        for (code, reason) in [
            (1006, "suspended 4102444800000"), (1008, "too many messages"), (1008, "suspended"),
            (1008, "suspended +4102444800000"), (1008, "suspended 4102444800000 extra"), (1008, "suspended 1e15"),
        ] {
            await relay.socketEnded(code: code, reason: Data(reason.utf8), status: nil)
            #expect(await relay.blockedUntil == .distantPast)
        }
        await relay.socketEnded(code: 1008, reason: Data("no access".utf8), status: nil)
        #expect(await relay.blockedUntil == .distantFuture)
    }

    @Test(arguments: [-120.0, 0.0, 120.0])
    func aBlockedQueueWakesOnlyWhenItsTimedSuspensionEnds(_ offset: Double) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        let courier = Courier(folder: folder)
        let id = try #require(courier.send(text: "Keep it", attachments: []))
        courier.transport = relay
        _ = await courier.connectedTransport()
        PanelAnswers.clear(session)
        courier.clockOffset = offset
        courier.automaticDelivery = true
        defer { courier.cancelWake() }
        let until = Date().addingTimeInterval(3600)
        await relay.block(for: "suspended", until: until)
        #expect(courier.wakeDeadline == until.addingTimeInterval(offset))
        // Reopening while blocked must arm the same timer, even when the device clock was corrected.
        courier.cancelWake()
        await courier.refresh()
        #expect(courier.wakeDeadline == until.addingTimeInterval(offset))
        #expect(PanelAnswers.requests(in: session).isEmpty)
        await relay.block(for: "inactive", until: nil)
        #expect(courier.wakeDeadline == nil && courier.blockedUntil == .distantFuture)
        #expect(courier.record.hasManifest(id))
    }

    @Test(arguments: [-120.0, 120.0])
    func aLocalRetryAndARelayQuotaKeepTheirOwnClocks(_ offset: Double) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let courier = Courier(folder: folder)
        let id = try #require(courier.send(text: "Keep it", attachments: []))
        courier.transport = try device(session: session)
        courier.clockOffset = offset
        courier.automaticDelivery = true
        defer { courier.cancelWake() }
        let now = Date()
        courier.retryNow = { now }
        courier.record.write(now.addingTimeInterval(offset / 2), of: id, in: .notBefore)
        let date = try #require(courier.record.date(of: id, in: .notBefore))
        let localWait = offset > 0
        #expect(courier.isHeldBack(id) == localWait)
        #expect(courier.hasDeliveryWork == !localWait)
        #expect(courier.wakeDeadline == (localWait ? date.addingTimeInterval(offset) : nil))
        courier.cancelWake()
        try #require(courier.record.add(id, to: .cap))
        #expect(courier.isHeldBack(id) == !localWait)
        #expect(courier.hasDeliveryWork == localWait)
        #expect(courier.wakeDeadline == (localWait ? nil : date))
    }

    @Test func aBlockDuringASendLeavesTheExactEnvelopePending() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        PanelAnswers.device.withLock { $0 = relay.diagnosticID }
        try await relay.authorize()
        let item = Instruction(text: "Keep it")
        let flight = folder.appendingPathComponent(relay.diagnosticID + "-post-" + item.id + "/flight.json")
        #expect(await relay.submit(item, files: [], isEdit: false) == .unreachable)
        let before = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: flight))
        #expect(before.wire != nil)
        #expect(await !relay.canSend)
        try await relay.snapshot()
        #expect(await relay.submit(item, files: [], isEdit: false) == .unreachable)
        let after = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: flight))
        #expect(after.wire == before.wire)
    }

    @Test func aNewNameIsKept() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let device = try device(session: session)
        let courier = Courier(folder: folder)
        PanelAnswers.device.withLock { $0 = device.diagnosticID }
        courier.transport = device
        courier.take(.pairing(.paired))
        #expect(try await courier.names(of: device).device.alias == "Old")
        #expect(courier.knownPanel?.aliases?.device.alias == "Old")
        _ = try await courier.names(of: device, saving: .init(device: device.diagnosticID, revision: 1, alias: "New"))
        let next = Courier(folder: folder)
        next.transport = device
        #expect(next.knownPanel?.aliases?.device.alias == "New")
    }

    @Test func itIsKeptForThisDeviceAndGoesWhenRevoked() throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let device = try device()
        let usage = try usage()
        let file = folder.appendingPathComponent(LastPanel.file)
        func opened() -> Courier {
            let courier = Courier(folder: folder)
            courier.transport = device
            return courier
        }
        let courier = opened()
        courier.remember { $0.usage = usage }
        #expect(courier.knownPanel == nil && !FileManager.default.fileExists(atPath: file.path), "not linked yet")
        courier.take(.pairing(.paired))
        courier.take(.link(Link(reached: true)))
        courier.take(.host(HostPresence(connected: true, since: .distantPast)))
        courier.take(.host(HostPresence(attendance: .init(at: Date(), agent: "Codex", attended: true))))
        courier.remember { $0.usage = usage }
        #expect(courier.heldLight() == nil, "answered: the facts speak")

        let next = opened()
        #expect(next.knownPanel?.usage == usage && next.heldLight()?.agent == "Codex")
        next.take(.pairing(.paired))
        next.take(.link(Link(reached: false)))
        #expect(next.heldLight() == nil, "a real failure is said")
        next.lastPanel = LastPanel(device: "another", usage: usage)
        #expect(next.knownPanel == nil)
        opened().take(.pairing(.revoked))
        #expect(!FileManager.default.fileExists(atPath: file.path) && opened().knownPanel == nil)
    }

    #if os(iOS)
    @available(iOS 26, *)
    private func lines(_ window: UIWindow, until text: String) async throws -> [String] {
        var lines: [String] = []
        for _ in 0..<40 where !lines.contains(where: { $0.contains(text) }) {
            try await Task.sleep(for: .milliseconds(50))
            lines = try window.readLines()
        }
        return lines
    }

    /// Reads what the panel draws the moment it opens in an app that has just been launched, and when the first attempt fails.
    @Test func thePanelOpensAsItWas() async throws {
        guard #available(iOS 26, *) else { return }
        let region = Wink.region
        defer { Wink.region = region }
        Wink.region = Locale(identifier: "en_ES")
        let device = try device()
        let courier = Wink.courier
        let before = (courier.lastLight, courier.lastPanel)
        courier.transport = device
        courier.networkDown = false
        defer {
            courier.transport = nil
            (courier.lastLight, courier.lastPanel) = before
        }
        courier.lastLight = LastLight(light: .green, device: device.diagnosticID, agent: "Codex")
        courier.lastPanel = LastPanel(device: device.diagnosticID, usage: try usage(), checked: Date(), signed: Date())
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: WinkConnectionSheet(cloud: device.diagnosticOrigin) {})
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        let opened = try await lines(window, until: "Agent")
        #expect(opened.contains { $0.contains("Resets") } && !opened.contains { $0.contains("AM") || $0.contains("PM") }, "\(opened)")
        for text in ["98 of 135 remaining", "Verified", "Codex", "Device ID"] {
            #expect(opened.contains { $0.contains(text) }, "\(text): \(opened)")
        }
        #expect(!opened.contains { $0.contains("Unknown") || $0.contains("Connecting") }, "\(opened)")

        courier.take(.link(Link(reached: false)))
        let failed = try await lines(window, until: "Unknown")
        for text in ["98 of 135 remaining", "Offline", "Unknown", "Device ID"] {
            #expect(failed.contains { $0.contains(text) }, "\(text): \(failed)")
        }
        #expect(!failed.contains { $0.contains("Verified") || $0.contains("Pending") }, "\(failed)")
    }

    @Test func theFigureStandsOutFromTwentyPercentAsItIsRead() throws {
        func left(_ count: Int) throws -> WeeklyUsage {
            let reset = Int(Date().timeIntervalSince1970 + 86_400) * 1000
            let body = #"{"media":135,"mediaLimit":135,"messages":\#(200 - count),"limit":200,"resetAt":\#(reset)}"#
            return try #require(WeeklyUsage(RelayAnswer.decode(RelayAnswer.Usage.self, from: Data(body.utf8))))
        }
        for (count, text, low) in [(71, "21%", false), (70, "20%", true), (67, "20%", true), (1, "<1%", true), (0, "0%", true)] {
            let usage = try left(count)
            #expect(usage.remainingPercent == text && usage.isLow == low, "\(count): \(usage.remainingPercent) \(usage.isLow)")
        }
    }

    @Test func theFigureIsDrawnAndReadAloud() throws {
        func drawn(_ messages: Int) throws -> (amber: Int, words: String) {
            let reset = Int(Date().timeIntervalSince1970 + 86_400) * 1000
            let body = #"{"media":130,"mediaLimit":135,"messages":\#(messages),"limit":200,"resetAt":\#(reset)}"#
            let quota = try #require(WeeklyUsage(RelayAnswer.decode(RelayAnswer.Usage.self, from: Data(body.utf8))))
            let view = QueueConnection(light: .green, isCompact: false, quota: quota)
            var picture: CGImage?
            UITraitCollection(userInterfaceStyle: .dark).performAsCurrent {
                let renderer = ImageRenderer(content: view.environment(\.colorScheme, .dark))
                renderer.scale = 2
                picture = renderer.cgImage
            }
            // 0xFBBF24, the dark amber.
            let amber = try Picture(#require(picture)).points { abs($0.r - 0xFB) < 12 && abs($0.g - 0xBF) < 12 && abs($0.b - 0x24) < 12 }
            return (amber.count, view.spoken)
        }
        let plenty = try drawn(134)
        let low = try drawn(135)
        #expect(plenty.amber == 0 && low.amber > 10, "\(plenty.amber) \(low.amber)")
        #expect(plenty.words.hasSuffix("Weekly quota remaining: 21%") && low.words.hasSuffix("Weekly quota remaining: 20%"), "\(low.words)")
    }

    /// Every text with a time.
    @Test func hoursFollowTheRegion() throws {
        let before = Wink.region
        defer { Wink.region = before }
        var evening = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        evening.hour = 18
        evening.minute = 24
        let date = try #require(Calendar.current.date(from: evening))
        for (region, hour, other) in [("en_ES", "18:24", "6:24"), ("en_US", "6:24", "18:24"), ("en_US@hours=h23", "18:24", "6:24")] {
            Wink.region = Locale(identifier: region)
            for text in [InboxNotice.computerOffline(date).text, DeliveryNotice.limit(.day, retryAt: date).text] {
                #expect(text.contains(hour) && !text.contains(other), "\(region): \(text)")
            }
        }
    }

    /// An address that takes the connection and never answers, as on a bad network: the panel's own check stays open.
    @Test func theFirstAttemptFailsAndSaysOffline() async throws {
        guard #available(iOS 26, *) else { return }
        let mute = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(mute) }
        var address = sockaddr_in()
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        withUnsafeMutablePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { address in
                #expect(bind(mute, address, size) == 0 && listen(mute, 4) == 0 && getsockname(mute, address, &size) == 0)
            }
        }
        let device = try device(origin: "https://127.0.0.1:\(UInt16(bigEndian: address.sin_port))")
        let courier = Wink.courier
        let before = (courier.lastLight, courier.lastPanel)
        courier.transport = device
        courier.networkDown = false
        defer {
            courier.transport = nil
            (courier.lastLight, courier.lastPanel) = before
        }
        courier.lastLight = LastLight(light: .green, device: device.diagnosticID, agent: "Codex")
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: WinkConnectionSheet(cloud: device.diagnosticOrigin) {})
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        _ = try await lines(window, until: "Agent")
        courier.take(.link(Link(reached: false)))
        // Not until "Offline": the check says it by itself when it gives up.
        let failed = try await lines(window, until: "Unknown")
        #expect(failed.contains { $0.contains("Offline") } && !failed.contains { $0.contains("Pending") }, "\(failed)")
    }

    /// The app now names another Wink Cloud: nothing of the one before is this one's.
    @Test func itConnectsToWinkCloudUnlessTheAppNamesAServerOfItsOwn() {
        #expect(Wink.cloudAddress(named: nil) == "https://cloud.trywink.dev")
        #expect(Wink.cloudAddress(named: ["WinkCloudURL": ""]) == "https://cloud.trywink.dev")
        #expect(Wink.cloudAddress(named: ["WinkCloudURL": "https://own.example"]) == "https://own.example")
    }

    @Test func anotherRelayShowsNothingOfTheLast() async throws {
        guard #available(iOS 26, *) else { return }
        let device = try device()
        let courier = Wink.courier
        let before = (courier.lastLight, courier.lastPanel)
        courier.transport = device
        courier.networkDown = false
        defer {
            courier.transport = nil
            (courier.lastLight, courier.lastPanel) = before
        }
        courier.lastLight = LastLight(light: .green, device: device.diagnosticID, agent: "Codex")
        courier.lastPanel = LastPanel(device: device.diagnosticID, usage: try usage(), checked: Date(), signed: Date())
        // The Inbox.
        let named = Wink.cloudAddress
        defer { Wink.cloudAddress = named }
        Wink.cloudAddress = device.diagnosticOrigin
        #expect(courier.isRestoring && Wink.shownPair == .enrolled, "opened again, it is still linked")
        #expect(Wink.weekLeft(heard: nil)?.remainingPercent == "85%")
        Wink.cloudAddress = "https://other.invalid"
        #expect(Wink.shownPair == .otherRelay)
        let heard = try usage()
        #expect(Wink.weekLeft(heard: nil) == nil && Wink.weekLeft(heard: heard) == nil)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: WinkConnectionSheet(cloud: "https://other.invalid") {})
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        let drawn = try await lines(window, until: "Agent")
        // The mismatch is known locally, before anyone asks the new address.
        #expect(drawn.contains { $0.contains("Different address") }, "\(drawn)")
        #expect(drawn.contains { $0.contains("Unknown") }, "\(drawn)")
        #expect(
            !drawn.contains { line in
                ["remaining", "Device ID", "Test round trip", "Last signed", "Verified", "Codex", ":"].contains { line.contains($0) }
            },
            "\(drawn)"
        )
    }

    @Test func theRoundTripWaitsForTheConnection() async throws {
        guard #available(iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let device = try device(session: session)
        let courier = Wink.courier
        let before = (courier.lastLight, courier.lastPanel)
        let outbox = courier.record.root.appendingPathComponent(Layout.outbox)
        func queued() -> Set<String> {
            Set(((try? FileManager.default.contentsOfDirectory(atPath: outbox.path)) ?? []).filter(WinkProtocol.isValidID))
        }
        let already = queued()
        courier.transport = device
        courier.networkDown = false
        defer {
            courier.transport = nil
            (courier.lastLight, courier.lastPanel) = before
            for id in queued().subtracting(already) { try? FileManager.default.removeItem(at: outbox.appendingPathComponent(id)) }
        }
        courier.take(.pairing(.paired))
        courier.take(.link(Link(reached: false, trying: true)))
        let identity = WinkConnectionStatus.Identity(channel: device.diagnosticChannel, device: device.diagnosticID)
        var said: [String] = []
        let never = await RoundTrip.run(UUID(), identity: identity, cloud: device.diagnosticOrigin, patience: 1) { said.append($0) }
        #expect(!never && said == [L("Could not start the test.")] && queued() == already)

        said = []
        let test = Task { await RoundTrip.run(UUID(), identity: identity, cloud: device.diagnosticOrigin) { said.append($0) } }
        try await Task.sleep(for: .milliseconds(300))
        #expect(said.isEmpty && queued() == already, "nothing is sent while it waits")
        // Said again until it is seen: its address answers nothing, and a real attempt that fails says so in between.
        for _ in 0..<100 where said.isEmpty {
            courier.take(.link(Link(reached: true)))
            courier.take(.host(HostPresence(connected: true, since: Date() - 5)))
            courier.take(.host(HostPresence(attendance: .init(at: Date(), agent: "Echo", attended: false))))
            try await Task.sleep(for: .milliseconds(100))
        }
        #expect(said.first == L("Test queued") && queued().subtracting(already).count == 1, "\(said)")
        test.cancel()
        #expect(await !test.value)
    }
    #endif
}

@available(macOS 26, iOS 26, *)
private final class PanelAnswers: URLProtocol, @unchecked Sendable {
    static let denySession = Mutex(false)
    static let unknownPath = Mutex<String?>(nil)
    static let device = Mutex("")
    // A previous session can still finish a poll after cancelAll. Keep its requests in its own log.
    private static let logHeader = "X-Test-Panel-Session"
    private static let logs = Mutex<[String: [String]]>([:])

    private static func key(_ session: URLSession) -> String {
        session.configuration.httpAdditionalHeaders![logHeader] as! String
    }

    static func clear(_ session: URLSession) {
        let id = key(session)
        logs.withLock { $0[id] = [] }
    }

    static func requests(in session: URLSession) -> [String] {
        let id = key(session)
        return logs.withLock { $0[id] ?? [] }
    }

    static func session() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PanelAnswers.self]
        configuration.httpAdditionalHeaders = [logHeader: UUID().uuidString]
        return URLSession(configuration: configuration)
    }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let id = request.value(forHTTPHeaderField: Self.logHeader)!
        Self.logs.withLock { $0[id, default: []].append(url.lastPathComponent) }
        func names(_ alias: String, _ revision: Int) -> String {
            let channel = String(repeating: "0", count: 32)
            let device = #"{"id":"\#(Self.device.withLock { $0 })","alias":"\#(alias)","revision":\#(revision)}"#
            return #"{"channel":"\#(channel)","account":{"alias":"","revision":0},"devices":[\#(device)]}"#
        }
        let json: String? =
            switch (request.httpMethod, url.lastPathComponent) {
            case ("GET", "session"): #"{"challenge":"AAAAAAAAAAAAAAAAAAAAAA"}"#
            case ("POST", "session"): #"{"token":"fixture","expires":4102444800000,"state":"enrolled"}"#
            case ("GET", "envelopes"): #"{"envelopes":[]}"#
            case ("POST", "envelopes"): #"{"error":"inactive"}"#
            case ("GET", "usage") where url.query == "include=state":
                #"{"media":37,"mediaLimit":135,"messages":12,"limit":200,"resetAt":4102444800000,"aliases":\#(names("Old", 1)),"host":{"connected":false}}"#
            case ("GET", "aliases"): names("Old", 1)
            case ("POST", "aliases"): names("New", 2)
            default: nil
            }
        // Anything else waits: a failure would cut the connection the test has made.
        guard let json else { return }
        let denied =
            request.httpMethod == "POST"
            && (url.lastPathComponent == "envelopes" || (url.lastPathComponent == "session" && Self.denySession.withLock { $0 }))
        let unknown = Self.unknownPath.withLock { $0 == url.lastPathComponent }
        client?.urlProtocol(
            self,
            didReceive: HTTPURLResponse(url: url, statusCode: unknown ? 404 : denied ? 403 : 200, httpVersion: nil, headerFields: nil)!,
            cacheStoragePolicy: .notAllowed
        )
        client?.urlProtocol(self, didLoad: Data((unknown ? #"{"error":"unknown"}"# : denied ? #"{"error":"inactive"}"# : json).utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@available(macOS 26, iOS 26, *)
extension RelayDevice {
    fileprivate func allowNextSnapshot() { nextSnapshot = .distantPast }

    func silentSocket() -> URLSessionWebSocketTask {
        let task = session.webSocketTask(with: URL(string: "wss://down.invalid/socket")!)
        socket = task
        watchSync(on: task)
        return task
    }
}

extension LastPanelTests {
    @Test func aPreviousPollDoesNotCountTowardTheNextPanel() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let previous = PanelAnswers.session()
        let current = PanelAnswers.session()
        defer {
            previous.cancelAll()
            current.cancelAll()
        }
        PanelAnswers.clear(current)
        _ = try await previous.data(from: URL(string: "https://down.invalid/envelopes")!)
        #expect(PanelAnswers.requests(in: previous) == ["envelopes"])
        #expect(PanelAnswers.requests(in: current).isEmpty)
    }

    @Test func aPlanWithoutWeeklyQuotaClearsTheOldBalanceAndStillReceives() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        PanelAnswers.unknownPath.withLock { $0 = "usage" }
        defer {
            session.cancelAll()
            PanelAnswers.unknownPath.withLock { $0 = nil }
        }
        let relay = try device(session: session)
        PanelAnswers.device.withLock { $0 = relay.diagnosticID }
        PanelAnswers.clear(session)
        let courier = Courier(folder: folder, transport: relay)
        await courier.refresh()
        let old = try usage()
        courier.remember { $0.usage = old }
        try await relay.snapshot()
        #expect(PanelAnswers.requests(in: session) == ["session", "session", "usage", "aliases", "envelopes"])
        #expect(courier.knownPanel?.aliases?.device.alias == "Old")
        #expect(courier.knownPanel?.usage == nil)
        #expect(courier.resting)
    }

    @Test func aMissingSessionEndpointDoesNotRemoveTheLastBalance() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        PanelAnswers.unknownPath.withLock { $0 = "session" }
        defer {
            session.cancelAll()
            PanelAnswers.unknownPath.withLock { $0 = nil }
        }
        let relay = try device(session: session)
        let courier = Courier(folder: folder, transport: relay)
        await courier.refresh()
        let old = try usage()
        courier.remember { $0.usage = old }
        PanelAnswers.clear(session)
        await #expect(throws: RelayFailure.self) { try await relay.snapshot() }
        #expect(PanelAnswers.requests(in: session) == ["session"])
        #expect(courier.knownPanel?.usage == old)
    }

    @Test(arguments: ["suspended", "inactive"])
    func anAccountBlockSurvivesRestartWithAPendingTask(_ mode: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer {
            session.cancelAll()
            PanelAnswers.denySession.withLock { $0 = false }
        }
        let relay = try device(session: session)
        try await relay.persist()
        let until = Int64(Date().timeIntervalSince1970 + 43_200) * 1000
        let expected = mode == "inactive" ? Date.distantFuture : Date(timeIntervalSince1970: Double(until) / 1000)
        let cause = mode == "inactive" ? "no access" : "suspended \(until)"
        await relay.socketEnded(code: 1008, reason: Data(cause.utf8), status: nil)
        try #require(await relay.blockedUntil == expected)
        let state = try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: folder.appendingPathComponent(RelayState.file)))
        let next = try RelayDevice(folder: folder, state: state, identity: await relay.identity, session: session)
        PanelAnswers.clear(session)
        PanelAnswers.denySession.withLock { $0 = true }
        let courier = Courier(folder: folder)
        let id = try #require(courier.send(text: "kept", attachments: []))
        courier.transport = next
        await courier.setDeliveryActive(true)
        defer { courier.cancelWake() }
        #expect(courier.blockedUntil == expected)
        #expect(courier.resting)
        #expect(PanelAnswers.requests(in: session).isEmpty)
        #expect(courier.record.hasManifest(id))
    }

    @Test(arguments: [true, false])
    func aStoredBlockEndsOnVerifiedAdmissionOrRevocation(_ readmitted: Bool) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let session = PanelAnswers.session()
        defer { session.cancelAll() }
        let relay = try device(session: session)
        try await relay.persist()
        await relay.block(for: "inactive", until: nil)
        let file = folder.appendingPathComponent(RelayState.file)
        let state = try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: file))
        let restored = try RelayDevice(folder: folder, state: state, identity: await relay.identity, session: session)
        try #require(await restored.blockedUntil == .distantFuture)
        if readmitted {
            try await restored.authorize(recheck: true)
        } else {
            await restored.retirePairing()
        }
        let latest = try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: file))
        let restarted = try RelayDevice(folder: folder, state: latest, identity: await relay.identity, session: session)
        #expect(await restarted.blockedUntil == .distantPast)
        #expect(latest.revoked == !readmitted)
    }
}
