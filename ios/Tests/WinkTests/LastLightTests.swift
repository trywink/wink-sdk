// swift-format-ignore-file: NeverForceUnwrap
import Foundation
import Synchronization
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

/// Opening never flashes red: the last light confirmed shows until Wink Cloud answers or the attempt
/// fails.
@Suite(.serialized, .sharesWink) @MainActor final class LastLightTests {
    private let folder = testFolder.appendingPathComponent(UUID().uuidString)
    private var kept: URL { folder.appendingPathComponent(LastLight.file) }

    init() throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    deinit { try? FileManager.default.removeItem(at: folder) }

    /// The app opened: nothing answered yet.
    private func opened() -> Courier {
        let courier = Courier(folder: folder, transport: TestTransport())
        courier.take(.pairing(.paired))
        return courier
    }
    private func says(_ courier: Courier, attended: Bool, at: Date = Date(), reason: String? = nil) {
        courier.take(.host(HostPresence(attendance: .init(at: at, attended: attended, reason: reason, heard: at))))
    }
    /// Closed while the agent was ready.
    private func closedOnGreen() {
        let courier = opened()
        courier.take(.link(Link(reached: true)))
        courier.take(.host(HostPresence(connected: true, since: .distantPast)))
        says(courier, attended: true)
        #expect(courier.shownLight() == .green)
    }

    @Test func theFirstTimeItIsChecking() {
        let courier = opened()
        #expect(courier.shownLight() == .checking && courier.light == .red)
        #expect(InboxNotice.current(pair: .enrolled, light: .checking) == .checking)
        courier.take(.link(Link(reached: true)))
        #expect(courier.shownLight() == .checking, "nothing is known of the computer yet")
        #expect(!FileManager.default.fileExists(atPath: kept.path))
        courier.take(.host(HostPresence(connected: true, since: .distantPast)))
        #expect(courier.shownLight() == .waitingForStatus)
        says(courier, attended: true)
        #expect(courier.shownLight() == .green)
    }

    @Test func withConnectionItIsOneLightAllAlong() {
        closedOnGreen()
        let courier = opened()
        var seen = [courier.shownLight()]
        courier.changed = { seen.append(courier.shownLight()) }
        courier.take(.link(Link(reached: true)))
        // For the eyes only.
        #expect(!courier.isConnected && courier.light != .green)
        courier.take(.host(HostPresence(connected: true, since: .distantPast)))
        says(courier, attended: true)
        #expect(seen.count == 4 && seen.allSatisfy { $0 == .green })
    }

    @Test func withTheComputerOffItChangesWhenWinkCloudSaysSo() {
        closedOnGreen()
        let courier = opened()
        courier.take(.link(Link(reached: true)))
        #expect(courier.shownLight() == .green)
        let since = Date(timeIntervalSince1970: 1_798_000_000)
        courier.take(.host(HostPresence(connected: false, since: since)))
        #expect(courier.shownLight() == .orange(since: since))
        #expect(opened().shownLight() == .orange(since: since), "the next time, that one")
    }

    @Test func itIsRedWhenTheAttemptFailsOrThereIsNoNetwork() {
        closedOnGreen()
        let courier = opened()
        courier.take(.link(Link(reached: false, trying: true)))
        #expect(courier.shownLight() == .green)
        courier.take(.link(Link(reached: false)))
        #expect(courier.shownLight() == .red)
        #expect(opened().shownLight() == .green, "a failure confirms nothing")

        let offline = opened()
        var told = 0
        offline.changed = { told += 1 }
        offline.networkDown = true
        #expect(offline.shownLight() == .red && told == 1)
    }

    @Test func aFirstCutWaitsForItsAttempt() {
        closedOnGreen()
        let courier = opened()
        courier.take(.link(Link(reached: true)))
        courier.take(.host(HostPresence(connected: true, since: .distantPast)))
        says(courier, attended: false, reason: "Busy")
        courier.take(.link(Link(reached: false, trying: true)))
        #expect(courier.shownLight() == .yellow(reason: "Busy") && courier.light == .red && !courier.isConnected)
        courier.take(.link(Link(reached: false)))
        #expect(courier.shownLight() == .red)
    }

    @Test func theAgentHasTenSecondsToSpeak() {
        closedOnGreen()
        let courier = opened()
        let start = Date()
        courier.take(.link(Link(reached: true, since: start)))
        courier.take(.host(HostPresence(connected: true, since: .distantPast)))
        #expect(courier.light == .waitingForStatus)
        #expect(courier.shownLight(now: start.addingTimeInterval(9)) == .green)
        #expect(courier.shownLight(now: start.addingTimeInterval(10)) == .waitingForStatus)
        // Its word came, and it is an old one: nothing to wait for.
        says(courier, attended: true, at: start.addingTimeInterval(-86_400))
        #expect(courier.shownLight(now: start.addingTimeInterval(1)) == .waitingForStatus)
    }

    @Test func onlyTheLightIsKeptAndItGoesWhenRevoked() throws {
        let courier = opened()
        _ = courier.send(text: "A private task", attachments: [])
        courier.take(.link(Link(reached: true)))
        courier.take(.host(HostPresence(connected: true, since: .distantPast)))
        says(courier, attended: false, reason: "Busy")
        let saved = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: kept)) as? [String: Any])
        #expect(Set(saved.keys) == ["light"], "and the device, when it has one")
        courier.take(.pairing(.revoked))
        #expect(!FileManager.default.fileExists(atPath: kept.path) && courier.lastLight == nil)
        #expect(courier.shownLight() != .checking && !courier.isUndecided)
        #expect(opened().shownLight() == .checking)
    }

    @Test func anotherDeviceStartsWithoutIt() throws {
        try JSONEncoder().encode(LastLight(light: .green, device: "another")).write(to: kept)
        #expect(opened().shownLight() == .checking)
    }

    // MARK: What the sealed transport says of the connection

    @available(macOS 26, iOS 26, *)
    private func device(_ host: String, revoked: Bool = false) throws -> (RelayDevice, URLSession) {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [RelayAnswers.self]
        let session = URLSession(configuration: config)
        let phone = try Identity()
        let mac = try Identity()
        var state = RelayState(
            origin: "https://\(host).example",
            channel: Data(count: 16),
            kid: phone.keys.kid.relayHex,
            signing: mac.keys.signing,
            receiving: mac.keys.receiving,
            confirmedForUI: true
        )
        state.revoked = revoked
        return (try RelayDevice(folder: folder, state: state, identity: phone, session: session), session)
    }

    @Test func aRestoredDeviceShowsItsLightUntilTheAttemptFails() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let (device, session) = try device("down")
        defer { session.cancelAll() }
        try JSONEncoder().encode(LastLight(light: .green, device: device.diagnosticID)).write(to: kept)
        let courier = Courier(folder: folder)
        courier.transport = device
        #expect(courier.isRestoring && courier.shownLight() == .green)
        var links: [Link] = []
        await device.connect { said in
            if case .link(let link) = said { links.append(link) }
            return courier.take(said)
        }
        #expect(links.map(\.reached) == [false] && links.first?.trying == false)
        #expect(courier.pairing == .unpaired && courier.isRestoring && courier.shownLight() == .red)
        // Away and back: it tries again before it says so.
        await device.foreground(false)
        #expect(courier.link?.trying == true && courier.shownLight() == .green)
        await device.foreground(true)
        #expect(courier.link?.trying == false && courier.shownLight() == .red)
        await device.foreground(false)
    }

    #if os(iOS)
    /// The send waits with no «!», and nothing says «Pending» of a device linked before.
    @Test func meanwhileTheSendWaitsWithNoAlarm() throws {
        guard #available(iOS 26, *) else { return }
        let (device, session) = try device("down")
        let state = OverlayState()
        let named = Wink.cloudAddress
        Wink.cloudAddress = device.diagnosticOrigin
        // No round of anybody's in between: this test never waits.
        Wink.courier.transport = device
        Wink.courier.networkDown = false
        defer {
            Wink.courier.transport = nil
            Wink.cloudAddress = named
            session.cancelAll()
        }
        state.reload()
        #expect(state.light == .checking && state.inboxNotice == .checking)
        #expect(!state.canSend && !state.isOffline)
        var done = false
        Wink.performIfConnected { done = true }
        #expect(!done && !Wink.isPresentingConnections)
        Wink.courier.take(.link(Link(reached: false)))
        state.reload()
        #expect(state.light == .red && state.inboxNotice == .unreachable && state.isOffline)
        #expect(Wink.canQueueReply && Wink.canReply && !Wink.canSend)
        Wink.courier.take(.link(Link(reached: false, outdated: true)))
        #expect(!Wink.canReply)
        Wink.courier.take(.link(Link(reached: false)))
        Wink.courier.take(.pairing(.revoked))
        state.reload()
        #expect(state.inboxNotice == .revoked && state.isOffline)
        #expect(!Wink.canReply)
    }

    /// Back in the app, «Send» stays as it was until the check answers, and what is sent meanwhile is kept.
    @Test func theSendKeepsItsLastStateWhileItIsChecked() throws {
        guard #available(iOS 26, *) else { return }
        let (device, session) = try device("down")
        let state = OverlayState()
        let named = Wink.cloudAddress
        Wink.cloudAddress = device.diagnosticOrigin
        let before = Wink.courier.lastLight
        Wink.courier.transport = device
        Wink.courier.networkDown = false
        defer {
            Wink.courier.lastLight = before
            Wink.courier.transport = nil
            Wink.cloudAddress = named
            session.cancelAll()
        }
        let known: [(ChannelLight, Bool)] = [
            (.green, true), (.yellow(reason: nil), true), (.echo, true), (.waitingForStatus, true), (.orange(since: nil), false),
        ]
        Wink.courier.take(.link(Link(reached: false, trying: true)))
        #expect(Wink.courier.isUndecided)
        for (light, sends) in known {
            Wink.courier.lastLight = LastLight(light: light, device: device.diagnosticID)
            state.reload()
            #expect(state.canSend == sends && state.isOffline == !sends, "\(light)")
        }
        Wink.courier.lastLight = LastLight(light: .green, device: device.diagnosticID)
        var done = false
        Wink.performIfConnected { done = true }
        #expect(done && !Wink.isPresentingConnections)
        // Another device's light says nothing of this one; and a real failure is said.
        Wink.courier.take(.link(Link(reached: false, trying: true)))
        Wink.courier.lastLight = LastLight(light: .green, device: "another")
        state.reload()
        #expect(!state.canSend && !state.isOffline)
        Wink.courier.lastLight = LastLight(light: .green, device: device.diagnosticID)
        Wink.courier.take(.link(Link(reached: false)))
        state.reload()
        #expect(!state.canSend && state.isOffline)
    }
    #endif

    @Test func aCutSaysItIsTryingAndTheAttemptDecides() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let (device, session) = try device("up")
        defer { session.cancelAll() }
        var links: [Link] = []
        await device.hear {
            if case .link(let link) = $0 { links.append(link) }
            return true
        }
        try await device.authorize()
        await device.poll()
        await device.announceLoss(wasCut: true)
        #expect(links.map(\.reached) == [true, false] && links.last?.trying == true)
        RelayAnswers.cut.withLock { $0 = true }
        defer { RelayAnswers.cut.withLock { $0 = false } }
        await device.poll()
        #expect(links.map(\.trying) == [false, true, false])
        // Lost for sure, another attempt changes nothing.
        await device.announceLoss(wasCut: false)
        await device.poll()
        #expect(links.count == 3)
        await device.foreground(false)
    }
}

@available(macOS 26, iOS 26, *)
extension RelayDevice {
    fileprivate func hear(_ receive: @escaping @MainActor @Sendable (Inbound) -> Bool) { sink = receive }
}

@available(macOS 26, iOS 26, *)
private final class RelayAnswers: URLProtocol, @unchecked Sendable {
    static let cut = Mutex(false)
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let json: String? =
            switch (request.httpMethod, url.lastPathComponent) {
            case _ where url.host == "down.example": nil
            case ("GET", "session"): #"{"challenge":"AAAAAAAAAAAAAAAAAAAAAA"}"#
            case ("POST", "session"): #"{"token":"fixture","expires":4102444800000,"state":"enrolled"}"#
            case ("GET", "envelopes"): Self.cut.withLock { $0 } ? nil : #"{"envelopes":[]}"#
            default: nil
            }
        guard let json else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        client?.urlProtocol(
            self,
            didReceive: HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!,
            cacheStoragePolicy: .notAllowed
        )
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
