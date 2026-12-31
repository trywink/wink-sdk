// swift-format-ignore-file: NeverForceUnwrap
import Foundation
import Synchronization
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

@available(macOS 26, iOS 26, *)
private final class EnrolmentResponse: URLProtocol, @unchecked Sendable {
    static let invites = Mutex<[String: Data]>([:])
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let result: (Int, String)
        switch (url.lastPathComponent, url.host) {
        case ("devices", "repair.example"), ("devices", "moved.repair.example"): result = (200, "{}")
        case ("session", "repair.example"), ("session", "moved.repair.example"):
            result =
                request.httpMethod == "GET"
                ? (200, #"{"challenge":"AAAAAAAAAAAAAAAAAAAAAA"}"#)
                : (200, #"{"token":"fixture","expires":4102444800000,"state":"pending"}"#)
        case ("session", "old.example"): result = (400, url.query == "client=ios/0.1.4" ? #"{"error":"outdated","oldest":"9"}"# : "{}")
        case ("devices", "limit.example"): result = (429, #"{"error":"too_many_devices"}"#)
        case ("devices", "conflict.example"): result = (409, #"{"error":"link_conflict"}"#)
        case ("devices", "expired.example"): result = (410, #"{"error":"expired"}"#)
        case ("devices", "temporary.example"): result = (503, #"{"error":"unavailable"}"#)
        case ("devices", "slow.example"): result = (429, #"{"error":"rate_limited","retryAt":4102444800000}"#)
        case ("devices", "used.example"): result = (410, #"{"error":"used"}"#)
        case ("session", "used.example"): result = (403, #"{"error":"unknown_key"}"#)
        default: result = (500, "{}")
        }
        let invitation = Self.invites.withLock { $0[url.lastPathComponent] }
        let response = HTTPURLResponse(url: url, statusCode: invitation != nil ? 200 : result.0, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: invitation ?? Data(result.1.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor @Test(arguments: ["limit", "conflict", "expired", "used", "temporary", "slow"])
func pairingRecoversFromRefusal(host: String) async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let folder = testFolder.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [EnrolmentResponse.self]
    let session = URLSession(configuration: config)
    defer { session.cancelAll() }
    let phone = try Identity()
    let mac = try Identity()
    let state = RelayState(
        origin: "https://\(host).example",
        channel: Data(count: 16),
        kid: phone.keys.kid.relayHex,
        signing: mac.keys.signing,
        receiving: mac.keys.receiving,
        enrolment: Data([1])
    )
    let device = try RelayDevice(folder: folder, state: state, identity: phone, session: session)
    try await device.persist()
    let courier = Courier(folder: folder)
    await device.connect { courier.take($0) }
    await device.foreground(false)
    let retry = host == "temporary" || host == "slow"
    let saved = try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: folder.appendingPathComponent("device.json")))
    #expect(saved.revoked == !retry)
    #expect((saved.enrolment != nil) == retry)
    #expect(courier.pairing == (retry ? .unpaired : .revoked))
}

/// Told that its version is too old, the phone says so, stays paired and keeps asking.
@MainActor @Test func anOldVersionOfWinkSaysThatTheAppNeedsAnUpdate() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let folder = testFolder.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [EnrolmentResponse.self]
    let session = URLSession(configuration: config)
    defer { session.cancelAll() }
    let phone = try Identity()
    let mac = try Identity()
    let state = RelayState(
        origin: "https://old.example",
        channel: Data(count: 16),
        kid: phone.keys.kid.relayHex,
        signing: mac.keys.signing,
        receiving: mac.keys.receiving,
        enrolment: nil
    )
    let device = try RelayDevice(folder: folder, state: state, identity: phone, session: session)
    try await device.persist()
    let courier = Courier(folder: folder)
    await device.connect { courier.take($0) }
    await device.foreground(false)
    #expect(courier.link?.reached == false && courier.link?.outdated == true)
    #expect(await !device.state.revoked)
    let status = WinkConnectionStatus(
        channel: "c",
        matches: true,
        pairing: .paired,
        reached: false,
        host: courier.host,
        now: .now,
        outdated: true
    )
    #expect(status.cloudState(checking: false, reachable: true) == .outdated)
    #expect(status.cloudState(checking: false, reachable: false) == .offline)
    #expect(InboxNotice.current(pair: .enrolled, light: .red, outdated: true) == .outdated)
    // Once it gets in, or for a phone that is not linked, there is nothing to say.
    #expect(
        !WinkConnectionStatus(channel: "c", matches: true, pairing: .paired, reached: true, host: courier.host, now: .now, outdated: true)
            .outdated
    )
    #expect(InboxNotice.current(pair: .missing, light: .red, outdated: true) == .notPaired)
}

/// One phone paired with a Mac on a channel, and the invitations of any other.
@available(macOS 26, iOS 26, *)
@MainActor private final class PairingBench {
    let root = testFolder.appendingPathComponent(UUID().uuidString)
    let old: Identity, mac: Identity
    let channel = Data(count: 16), origin = "https://repair.example"
    let session: URLSession
    var link: URL { root.appendingPathComponent(".relay") }
    var voiceNotes: URL { root.appendingPathComponent("voice") }
    var vault: URL { root.appendingPathComponent("vault") }
    var saved: URL { link.appendingPathComponent("device.json") }
    var keys: RelayKeys {
        let vault = vault
        return RelayKeys(
            save: { try $1.write(to: vault.appendingPathComponent($0), options: .withoutOverwriting) },
            read: { try Data(contentsOf: vault.appendingPathComponent($0)) },
            remove: { name in
                let removal: Void? = try? FileManager.default.removeItem(at: vault.appendingPathComponent(name))
                return removal != nil
            }
        )
    }

    init(revoked: Bool = true) async throws {
        old = try Identity()
        mac = try Identity()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [EnrolmentResponse.self]
        session = URLSession(configuration: config)
        for folder in [link, vault] { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
        var state = RelayState(
            origin: origin,
            channel: channel,
            kid: old.keys.kid.relayHex,
            signing: mac.keys.signing,
            receiving: mac.keys.receiving
        )
        state.revoked = revoked
        state.handed["old"] = Date()
        state.after = 21
        try await RelayDevice(folder: link, state: state, identity: old, session: session).install(keys)
    }

    // A device may still poll once more: its session must outlive it.
    func close() {
        try? FileManager.default.removeItem(at: root)
    }

    var oldKey: String { old.keys.kid.relayHex }
    var vaulted: [String] { (try? FileManager.default.contentsOfDirectory(atPath: vault.path)) ?? [] }

    func invite<T>(_ host: Identity, _ channel: Data, _ use: (String) async throws -> T) async throws -> T {
        let now = UInt64(Date().timeIntervalSince1970 * 1000)
        let invitation = try host.invite(channel: channel, now: now, expires: now + 3_600_000)
        let id = invitation.reference.id.relayHex
        EnrolmentResponse.invites.withLock { $0[id] = invitation.bytes }
        defer { EnrolmentResponse.invites.withLock { $0[id] = nil } }
        return try await use(invitation.reference.text)
    }

    func pair(_ host: Identity, _ channel: Data, at relay: String? = nil) async throws -> RelayDevice {
        try await invite(host, channel) {
            try await RelayDevice.pair($0, address: relay ?? origin, name: "Test", folder: link, keys: keys, session: session)
        }
    }

    func pair(_ courier: Courier, _ host: Identity, _ channel: Data, at relay: String? = nil) async throws {
        try await invite(host, channel) {
            try await courier.pair($0, relay: relay ?? origin, name: "Test", link: link, keys: keys, session: session)
        }
    }

    /// The app as it was used on the first channel: a task with its capture, a reply, a card half written, and files that are the app's.
    ///
    /// With its voice notes apart: a change of channel deletes them, and those of the tests that run beside are not its.
    func courier() -> Courier {
        let courier = Courier(folder: root)
        courier.voiceNotes = voiceNotes
        return courier
    }

    func used() throws -> (Courier, task: String) {
        let courier = courier()
        courier.restore(from: link, keys: keys, session: session)
        #expect(!courier.hasUnsent)
        let capture = RecordingFile.capture(in: root)
        try Data([7]).write(to: capture)
        let task = try #require(courier.send(text: "Private to the first channel", attachments: [capture]))
        #expect(courier.hasUnsent)
        try Data("draft".utf8).write(to: root.appendingPathComponent(".draft.json"))
        try Data("app".utf8).write(to: root.appendingPathComponent("app.txt"))
        try Data("{}".utf8).write(to: root.appendingPathComponent(Layout.config))
        #expect(courier.take(.entries([ThreadEntry(id: WinkProtocol.makeID(), thread: task, kind: .note, text: "Reply")])))
        return (courier, task)
    }
}

@MainActor @Test(arguments: ["same", "channel", "computer", "relay", "unreadable"])
func aRevokedPairingGivesWayToAnyOtherWithFreshKeys(to change: String) async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let bench = try await PairingBench()
    defer { bench.close() }
    if change == "unreadable" { try Data("{".utf8).write(to: bench.saved) }
    let host = change == "computer" ? try Identity() : bench.mac
    let channel = change == "channel" ? Data(repeating: 1, count: 16) : bench.channel
    let relay = change == "relay" ? "https://moved.repair.example" : bench.origin
    let device = try await bench.pair(host, channel, at: relay)
    let state = await device.state
    #expect(state.origin == relay)
    #expect(state.channel == channel)
    #expect(state.signing == host.keys.signing)
    #expect(state.kid != bench.oldKey)
    #expect(state.handed.isEmpty)
    #expect(state.after == 0)
    #expect(!state.revoked)
    #expect(try RelayDevice.restore(bench.link, keys: bench.keys).diagnosticID == device.diagnosticID)
    if change != "unreadable" { #expect(bench.vaulted == [device.diagnosticID]) }
}

@MainActor @Test(arguments: ["channel", "computer"])
func whilePairedAnotherIsRefused(_ change: String) async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let bench = try await PairingBench(revoked: false)
    defer { bench.close() }
    let host = change == "computer" ? try Identity() : bench.mac
    let channel = change == "channel" ? Data(repeating: 1, count: 16) : bench.channel
    await #expect(throws: (any Error).self) { try await bench.pair(host, channel) }
    #expect(try RelayDevice.restore(bench.link, keys: bench.keys).diagnosticID == bench.oldKey)
    #expect(bench.vaulted == [bench.oldKey])
}

@Test func aPairingFailureSaysItsOwnReason() {
    guard #available(macOS 26, iOS 26, *) else { return }
    func relay(_ status: Int, _ code: String, retry: Date? = nil) -> PairingFailure {
        .init(RelayFailure(status: status, code: code, retryAt: retry))
    }
    #expect(relay(429, "too_many_devices") == .full)
    #expect(relay(409, "link_conflict") == .rejected)
    #expect(relay(410, "expired") == .expired)
    #expect(relay(410, "used") == .expired)
    #expect(relay(429, "rate_limited", retry: Date()) == .unavailable)
    #expect(relay(503, "unavailable") == .unavailable)
    #expect(PairingFailure(PairingRefusal.stillPaired) == .stillPaired)
    #expect(PairingFailure(PairingRefusal.cannotSave) == .cannotSave)
    #expect(PairingFailure(SealError.badSignature) == .rejected)
    #expect(PairingFailure(PairingExchange.Failure.invalidCode) == .wrongCode)
    #expect(PairingFailure(PairingExchange.Failure.unavailable) == .unavailable)
    #expect(PairingFailure(URLError(.notConnectedToInternet)) == .offline)
}

/// Every file under a folder, by its path in it.
private func contents(_ folder: URL) -> [String: Data] {
    let base = folder.resolvingSymlinksInPath().path + "/"
    var found: [String: Data] = [:]
    for case let url as URL in FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil) ?? .init() {
        if let data = try? Data(contentsOf: url) {
            found[url.resolvingSymlinksInPath().path.replacingOccurrences(of: base, with: "")] = data
        }
    }
    return found
}

/// Another channel, computer or relay starts clean, and what the previous one had is deleted.
@MainActor @Test(arguments: ["channel", "computer", "relay", "unreadable"])
func anotherPairingDeletesWhatThePreviousOneHad(_ change: String) async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let fm = FileManager.default
    let bench = try await PairingBench()
    defer { bench.close() }
    let (courier, task) = try bench.used()
    let voice = bench.voiceNotes.appendingPathComponent("wink-voice-" + UUID().uuidString)
    try fm.createDirectory(at: voice, withIntermediateDirectories: true)
    if change == "unreadable" { try Data("{".utf8).write(to: bench.saved) }
    try JSONEncoder().encode(LastLight(light: .green, device: bench.oldKey)).write(to: bench.root.appendingPathComponent(LastLight.file))

    let host = change == "channel" || change == "relay" ? bench.mac : try Identity()
    let channel = change == "channel" ? Data(repeating: 1, count: 16) : bench.channel
    let relay = change == "relay" ? "https://moved.repair.example" : bench.origin
    var told = 0
    courier.recordReplaced = { told += 1 }
    try await bench.pair(courier, host, channel, at: relay)
    #expect(told == 1)
    let device = try #require(courier.transport as? RelayDevice)
    #expect(device.diagnosticOrigin == relay)
    #expect(bench.vaulted == [device.diagnosticID], "the old key left the keychain")
    #expect(courier.record.instruction(task) == nil)
    #expect(!courier.hasUnsent)
    #expect(!fm.fileExists(atPath: voice.path))
    // Nothing but the pairing and what is the app's: nothing of the previous one, not even set aside.
    let left = contents(bench.root).keys.filter { !$0.hasPrefix("vault/") }
    #expect(Set(left) == [".owner", ".relay/device.json", "app.txt", Layout.config])

    // The first channel again starts clean too.
    await device.retirePairing()
    try await bench.pair(courier, bench.mac, bench.channel)
    #expect(courier.record.instruction(task) == nil)
}

/// Nothing is lost until the new pairing is made: no network, or a relay that refuses it, leaves all as it was.
@MainActor @Test(arguments: ["temporary", "expired", "used"])
func aPairingThatFailsLosesNothing(_ relay: String) async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let bench = try await PairingBench()
    defer { bench.close() }
    let (courier, task) = try bench.used()
    // A round of the courier's may still be ending: what it writes is not the pairing's doing.
    await courier.finishRound()
    let before = contents(bench.root)
    courier.recordReplaced = { Issue.record("nothing took its place") }
    await #expect(throws: (any Error).self) {
        try await bench.pair(courier, bench.mac, bench.channel, at: "https://\(relay).example")
    }
    #expect((courier.transport as? RelayDevice)?.diagnosticID == bench.oldKey)
    #expect(courier.record.instruction(task) != nil && courier.hasUnsent)
    await courier.finishRound()
    #expect(contents(bench.root) == before)
    #expect(bench.vaulted == [bench.oldKey])
}

@MainActor @Test func theSameChannelAndComputerKeepTheirRecord() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let bench = try await PairingBench()
    defer { bench.close() }
    let (courier, task) = try bench.used()
    courier.recordReplaced = { Issue.record("nothing took its place") }
    try await bench.pair(courier, bench.mac, bench.channel)
    #expect((courier.transport as? RelayDevice)?.diagnosticID != bench.oldKey)
    #expect(courier.record.instruction(task)?.text == "Private to the first channel")
    #expect(try courier.record.folder(of: .thread).checkResourceIsReachable() && courier.hasUnsent)
    #expect(try String(contentsOf: bench.root.appendingPathComponent(".draft.json"), encoding: .utf8) == "draft")
}

/// A kill between any two deletions: the next start ends them before anything is sent or shown.
@MainActor @Test func aRecordHalfDeletedIsFinishedAtTheNextStart() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let fm = FileManager.default
    let bench = try await PairingBench()
    defer { bench.close() }
    let (_, task) = try bench.used()
    // device.json already names the second channel, and a first folder had gone.
    let device = try await bench.pair(bench.mac, Data(repeating: 1, count: 16))
    try fm.removeItem(at: bench.root.appendingPathComponent(".offline"))
    let started = bench.courier()
    var told = 0
    started.recordReplaced = { told += 1 }
    started.restore(from: bench.link, keys: bench.keys, session: bench.session)
    #expect(told == 1)
    #expect((started.transport as? RelayDevice)?.diagnosticID == device.diagnosticID)
    #expect(started.record.instruction(task) == nil && !started.hasUnsent)
    // And once only.
    let ours = try #require(started.send(text: "For the second", attachments: []))
    let again = bench.courier()
    again.restore(from: bench.link, keys: bench.keys, session: bench.session)
    #expect(again.record.instruction(ours) != nil)
}

@MainActor @Test func aRefusedPairingLeavesTheOneItHas() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let bench = try await PairingBench(revoked: false)
    defer { bench.close() }
    let courier = bench.courier()
    courier.restore(from: bench.link, keys: bench.keys, session: bench.session)
    let id = try #require(courier.send(text: "Stays", attachments: []))
    await #expect(throws: PairingRefusal.stillPaired) {
        try await bench.pair(courier, bench.mac, Data(repeating: 1, count: 16))
    }
    #expect((courier.transport as? RelayDevice)?.diagnosticID == bench.oldKey)
    #expect(courier.record.instruction(id) != nil)
}

/// Not only once the first round says it.
@MainActor @Test func aRevokedDeviceIsSeenAsSuchBeforeAnyRound() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let bench = try await PairingBench()
    defer { bench.close() }
    let courier = bench.courier()
    courier.restore(from: bench.link, keys: bench.keys, session: bench.session)
    #expect(courier.pairing == .revoked && !courier.isRestoring && !courier.isUndecided)
}
