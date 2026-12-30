// swift-format-ignore-file: NeverForceUnwrap
import Foundation
import Synchronization
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

// One send that cannot go never holds the others, and a kill never sends a task twice. Against a relay in this process
// where the same bytes under an id again are 200, and any others are 409 id_taken.

@available(macOS 26, iOS 26, *)
extension RelayDevice {
    fileprivate func ready() {
        isEnrolled = true
        token = "fixture"
        expiry = .distantFuture
    }
    /// The connection came back: every wait is over.
    fileprivate func reconnected() { backoff.end() }
    fileprivate func announced(transfer: Int?) {
        state.presence = Date()
        state.attendance = .init(at: Date(), attended: true)
        state.handles.winkTransfer = transfer
    }
    fileprivate func handed(_ id: String) { state.handed[id] = Date().addingTimeInterval(1000) }
}

@available(macOS 26, iOS 26, *)
private final class HeldRelay: URLProtocol, @unchecked Sendable {
    struct World {
        var held: [(id: String, bytes: Data)] = []
        var requests: [String] = []
        var envelopeAnswers: [Int] = []
        var uploadsFail = false
        /// Ids the service answers with an error of its own.
        var broken = Set<String>()
        /// Envelopes whose answer never arrives.
        var lostAnswers = 0
        var files = 0
        /// The clock an id is judged on, and how old it may be: over it, `422 id_too_old`.
        var now: Date?
        var oldest: TimeInterval = 600
        /// No network at all: the connection is never made.
        var offline = false
        var posted: [Data] = []
    }
    static let world = Mutex(World())
    static func reset() { world.withLock { $0 = World() } }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    private var body: Data {
        if let data = request.httpBody { return data }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var result = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count > 0 else { return result }
            result.append(buffer, count: count)
        }
    }
    /// Not the relay's origin nor one it allows: on iOS those go in a system session, which skips this stub and, from
    /// iOS 27, tries for five minutes.
    private static let storage = "https://storage.invalid/part"
    override func startLoading() {
        let url = request.url!
        let route = (request.httpMethod ?? "") + " " + url.lastPathComponent
        Self.world.withLock { $0.requests.append(route) }
        var status = 200
        var json = "{}"
        switch route {
        case "GET envelopes": json = #"{"envelopes":[]}"#
        case "POST files":
            let n = Self.world.withLock {
                $0.files += 1
                return $0.files
            }
            status = 201
            json = #"{"id":"\#(String(format: "%032x", n))","partSize":5242880,"parts":["\#(Self.storage)"]}"#
        case "GET upload":
            json = #"{"partSize":5242880,"parts":["\#(Self.storage)"]}"#
        case "PUT part":
            if Self.world.withLock({ $0.uploadsFail }) {
                // An upload that does not fit in its 300 s.
                client?.urlProtocol(self, didFailWithError: URLError(.timedOut))
                return
            }
        case "POST complete": status = 204
        case "POST envelopes":
            if Self.world.withLock({ $0.offline }) {
                client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
                return
            }
            let data = body
            let id = (try? Envelope(data))?.id ?? "?"
            Self.world.withLock { $0.posted.append(data) }
            if Self.world.withLock({ w in
                w.lostAnswers -= 1
                return w.lostAnswers >= 0
            }) {
                client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
                return
            }
            (status, json) = Self.world.withLock { w in
                if w.broken.contains(id) { return (503, #"{"error":"unavailable"}"#) }
                if let same = w.held.first(where: { $0.id == id }) {
                    if same.bytes == data {
                        w.envelopeAnswers.append(200)
                        return (200, #"{"id":"\#(id)","expires":4102444800000,"counted":true}"#)
                    }
                    w.envelopeAnswers.append(409)
                    return (409, #"{"error":"id_taken"}"#)
                }
                if let now = w.now, let made = WinkProtocol.time(of: id), now.timeIntervalSince(made) > w.oldest {
                    w.envelopeAnswers.append(422)
                    return (422, #"{"error":"id_too_old","now":\#(Int(now.timeIntervalSince1970 * 1000))}"#)
                }
                w.held.append((id, data))
                w.envelopeAnswers.append(201)
                return (201, #"{"id":"\#(id)","expires":4102444800000,"counted":true}"#)
            }
        default:
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["ETag": "fixture"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if status != 204 { client?.urlProtocol(self, didLoad: Data(json.utf8)) }
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// Copies the whole folder as soon as the real transport answers a send: the disk as it is if iOS kills the app before
/// the courier writes `.sent/<id>`.
@available(macOS 26, iOS 26, *)
private actor SnapshotTransport: WinkTransport {
    let inner: RelayDevice, from: URL, to: URL
    init(_ inner: RelayDevice, from: URL, to: URL) {
        self.inner = inner
        self.from = from
        self.to = to
    }
    nonisolated func release(_ id: String) { inner.release(id) }
    nonisolated func sweepFlights(keeping ids: Set<String>) { inner.sweepFlights(keeping: ids) }
    func connect(_ receive: @escaping @MainActor @Sendable (Inbound) -> Bool) async { await inner.connect(receive) }
    func refresh() async -> Bool { true }
    func send(_ instruction: Instruction, files: [URL]) async -> Outcome {
        let outcome = await inner.send(instruction, files: files)
        try? FileManager.default.copyItem(at: from, to: to)
        return outcome
    }
    func edit(_ instruction: Instruction, files: [URL]) async -> Outcome { await inner.edit(instruction, files: files) }
    func withdraw(_ id: String) async -> Outcome { await inner.withdraw(id) }
}

@Suite(.serialized) @MainActor struct StuckSendTests {
    private let fm = FileManager.default
    private let root = testFolder.appendingPathComponent("stuck-" + UUID().uuidString)

    @available(macOS 26, iOS 26, *)
    private func world() throws -> (URLSession, Identity, Identity, RelayState) {
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        HeldRelay.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [HeldRelay.self]
        let host = try Identity()
        let phone = try Identity()
        let state = RelayState(
            origin: "https://relay.invalid",
            channel: Data(count: 16),
            kid: phone.keys.kid.relayHex,
            signing: host.keys.signing,
            receiving: host.keys.receiving
        )
        return (URLSession(configuration: config), host, phone, state)
    }

    @available(macOS 26, iOS 26, *)
    private func text(_ bytes: Data, host: Identity, phone: Identity) throws -> String {
        let opened = try host.open(
            bytes,
            channel: Data(count: 16),
            trust: .host(devices: [phone.keys]),
            now: Date(),
            seen: [],
            latestForgotten: nil
        )
        return try WinkProtocol.decoder().decode(Instruction.self, from: opened.document).text
    }

    /// Written with no coverage: once the relay is reached it goes by itself, with a new id and what was uploaded, unless
    /// an earlier attempt may have got there.
    @Test(arguments: [("offline", 72, true), ("lost", 1, true), ("lost", 72, false), ("first", 72, true)] as [(String, Int, Bool)])
    func whatWasWrittenLongAgoGoesByItself(_ earlier: String, _ hours: Int, _ goes: Bool) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let age = TimeInterval(hours) * 3600
        let (session, host, phone, state) = try world()
        let device = try RelayDevice(folder: root.appendingPathComponent(".relay"), state: state, identity: phone, session: session)
        await device.ready()
        await device.announced(transfer: nil)
        let courier = Courier(folder: root, transport: device)
        let picture = root.appendingPathComponent("capture.png")
        try Data([137, 80, 78, 71, 13, 10, 26, 10]).write(to: picture)
        let id = try #require(courier.send(text: "From the train", attachments: [picture]))
        if earlier != "first" {
            HeldRelay.world.withLock { if earlier == "lost" { $0.lostAnswers = 1 } else { $0.offline = true } }
            await courier.refresh()
            await courier.finishRound()
            HeldRelay.world.withLock { $0.offline = false }
        }
        HeldRelay.world.withLock { $0.now = Date().addingTimeInterval(age) }
        for _ in 0..<6 {
            await device.reconnected()
            await courier.refresh()
            await courier.finishRound()
        }
        let (held, files) = HeldRelay.world.withLock { ($0.held, $0.files) }
        #expect(files == 1, "uploaded \(files) times")
        guard goes else {
            #expect(held.isEmpty && courier.record.contains(id, in: .expired))
            return
        }
        let sent = try #require(held.first)
        #expect(held.count == 1 && sent.id != id && courier.record.contains(sent.id, in: .sent) && courier.record.instruction(id) == nil)
        let opened = try host.open(
            sent.bytes,
            channel: Data(count: 16),
            trust: .host(devices: [phone.keys]),
            now: Date().addingTimeInterval(age),
            seen: [],
            latestForgotten: nil
        )
        let task = try WinkProtocol.decoder().decode(Instruction.self, from: opened.document)
        #expect(task.id == sent.id && task.text == "From the train" && task.attachments?.first?.file?.id == String(format: "%032x", 1))
    }

    /// Its card or its conversation is open, and it goes meanwhile under a new id: what is sent then is for that one.
    @Test func whatIsOpenWhileItsTaskChangesIDGoesToIt() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let (session, _, phone, state) = try world()
        let device = try RelayDevice(folder: root.appendingPathComponent(".relay"), state: state, identity: phone, session: session)
        await device.ready()
        let courier = Courier(folder: root, transport: device)
        let id = try #require(courier.send(text: "From the train", attachments: []))
        HeldRelay.world.withLock { $0.offline = true }
        await courier.refresh()
        await courier.finishRound()
        HeldRelay.world.withLock {
            $0.offline = false
            $0.now = Date().addingTimeInterval(3600)
        }
        for _ in 0..<4 {
            await device.reconnected()
            await courier.refresh()
            await courier.finishRound()
        }
        HeldRelay.world.withLock { $0.now = nil }
        let went = try #require(HeldRelay.world.withLock { $0.held.first?.id })
        #expect(went != id && courier.currentID(of: id) == went && courier.currentID(of: went) == went)

        #expect(courier.rewrite(id, text: "From the train, and more", replacing: nil))
        #expect(courier.record.instruction(went)?.text == "From the train, and more" && courier.record.instruction(id) == nil)
        // What follows it names the one that went.
        let correction = try #require(courier.send(text: "Better like this", attachments: [], kind: .correction, refersTo: id))
        #expect(courier.record.instruction(correction)?.refersTo == went)
        let message = try #require(courier.send(text: "One more thing", attachments: [], thread: id))
        #expect(courier.record.instruction(message)?.thread == went)
    }

    /// Killed after the relay took it and before the courier wrote so.
    @Test func duplicateAfterKillBetweenJournalRemovalAndSentMark() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let (session, host, phone, state) = try world()
        let live = root.appendingPathComponent("live")
        let snap = root.appendingPathComponent("snap")
        let device = try RelayDevice(folder: live.appendingPathComponent(".relay"), state: state, identity: phone, session: session)
        try fm.createDirectory(at: live.appendingPathComponent(".relay"), withIntermediateDirectories: true)
        await device.ready()
        let courier = Courier(folder: live, transport: SnapshotTransport(device, from: live, to: snap))
        let id = try #require(courier.send(text: "Delete the old branch", attachments: []))
        await courier.refresh()
        #expect(courier.record.contains(id, in: .sent))
        #expect(HeldRelay.world.withLock { $0.held.count } == 1)

        // The app starts again on the disk the kill left.
        #expect(!fm.fileExists(atPath: snap.appendingPathComponent(".sent").appendingPathComponent(id).path))
        let relay = snap.appendingPathComponent(".relay")
        let saved = try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: relay.appendingPathComponent("device.json")))
        #expect(saved.handed[id] != nil, "the transport knows that id went")
        let again = try RelayDevice(folder: relay, state: saved, identity: phone, session: session)
        await again.ready()
        let restarted = Courier(folder: snap, transport: again)
        for _ in 0..<4 {
            await again.reconnected()
            await restarted.refresh()
        }
        let (held, answers) = HeldRelay.world.withLock { ($0.held, $0.envelopeAnswers) }
        #expect(held.count == 1, "the computer gets the same task \(held.count) times")
        #expect(answers == [201, 200], "the same bytes went again")
        #expect(try text(held[0].bytes, host: host, phone: phone) == "Delete the old branch")
        #expect(restarted.record.contains(id, in: .sent))
    }

    /// An upload that never ends held every text after it forever.
    @Test func failingUploadHoldsEveryLaterText() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let (session, _, phone, state) = try world()
        let relay = root.appendingPathComponent(".relay")
        try fm.createDirectory(at: relay, withIntermediateDirectories: true)
        let device = try RelayDevice(folder: relay, state: state, identity: phone, session: session)
        await device.ready()
        await device.announced(transfer: nil)
        HeldRelay.world.withLock { $0.uploadsFail = true }
        let image = root.appendingPathComponent("capture.png")
        try Data(repeating: 7, count: 2000).write(to: image)
        let courier = Courier(folder: root.appendingPathComponent("queue"), transport: device)
        let first = try #require(courier.send(text: "With a capture", attachments: [image]))
        try await Task.sleep(for: .milliseconds(1100)) // Another second: the queue's order is the ids'.
        let texts = try (1...3).map { try #require(courier.send(text: "Only text \($0)", attachments: [])) }
        for _ in 0..<25 {
            await device.reconnected()
            await device.announced(transfer: nil)
            await courier.refresh()
        }
        #expect(texts.allSatisfy { courier.record.contains($0, in: .sent) })
        #expect(courier.notice(first) == .retrying)

        HeldRelay.world.withLock { $0.uploadsFail = false }
        for _ in 0..<3 {
            await device.reconnected()
            await device.announced(transfer: nil)
            await courier.refresh()
        }
        #expect(HeldRelay.world.withLock { $0.held.count } == 4)
        #expect(courier.notice(first) == nil)
    }

    /// A journal that cannot be read held its task and those after it, across restarts too.
    @Test func unreadableJournalHoldsTheQueue() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let (session, _, phone, state) = try world()
        let relay = root.appendingPathComponent(".relay")
        let queue = root.appendingPathComponent("queue")
        try fm.createDirectory(at: relay, withIntermediateDirectories: true)
        let courier = Courier(folder: queue)
        let first = try #require(courier.send(text: "First", attachments: []))
        try await Task.sleep(for: .milliseconds(1100))
        let second = try #require(courier.send(text: "Second", attachments: []))
        let journal = relay.appendingPathComponent(state.kid + "-post-" + first)
        try fm.createDirectory(at: journal, withIntermediateDirectories: true)
        try Data().write(to: journal.appendingPathComponent("flight.json"))
        for _ in 0..<2 { // Two starts.
            let device = try RelayDevice(folder: relay, state: state, identity: phone, session: session)
            await device.ready()
            let restarted = Courier(folder: queue, transport: device)
            for _ in 0..<10 {
                await device.reconnected()
                await restarted.refresh()
            }
        }
        let held = HeldRelay.world.withLock { $0.held.map(\.id) }
        #expect(held.sorted() == [first, second], "made again once, and nothing twice")
    }

    /// Uploaded as WNKT1, and the computer goes back to a version without it before the envelope leaves.
    @Test func transferredFlightHoldsTheQueueAfterHostRollback() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let (session, _, phone, state) = try world()
        let relay = root.appendingPathComponent(".relay")
        let queue = root.appendingPathComponent("queue")
        try fm.createDirectory(at: relay, withIntermediateDirectories: true)
        let device = try RelayDevice(folder: relay, state: state, identity: phone, session: session)
        await device.ready()
        let voice = root.appendingPathComponent("voice.m4a")
        try Data(repeating: 1, count: 900).write(to: voice)
        let courier = Courier(folder: queue)
        let first = try #require(courier.send(text: "With a voice note", attachments: [voice]))
        try await Task.sleep(for: .milliseconds(1100))
        let second = try #require(courier.send(text: "Only text", attachments: []))
        let source = try #require(courier.record.instruction(first))
        var travelled = source
        var file = Instruction.Attachment.File(
            id: String(repeating: "a", count: 32),
            key: String(repeating: "b", count: 64),
            sha256: String(repeating: "c", count: 64),
            size: 500
        )
        file.transfer = "wnkt1"
        file.sourceSize = 900
        travelled.attachments?[0].file = file
        let journal = relay.appendingPathComponent(state.kid + "-post-" + first)
        try fm.createDirectory(at: journal, withIntermediateDirectories: true)
        let flight = RelayDevice.Flight(source: source, travelled: travelled, wire: Data([1]))
        try JSONEncoder().encode(flight).write(to: journal.appendingPathComponent("flight.json"))
        courier.transport = device
        for _ in 0..<20 {
            await device.reconnected()
            await device.announced(transfer: nil)
            await courier.refresh()
        }
        let held = HeldRelay.world.withLock { $0.held.map(\.id) }
        #expect(held.contains(second))
    }

    /// The relay has it, the exact bytes are lost, and the task is not sent under another id.
    @Test func lostBytesOfADeliveredTaskNeverMakeASecondOne() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let (session, _, phone, state) = try world()
        let relay = root.appendingPathComponent(".relay")
        let queue = root.appendingPathComponent("queue")
        try fm.createDirectory(at: relay, withIntermediateDirectories: true)
        let courier = Courier(folder: queue)
        let id = try #require(courier.send(text: "Once", attachments: []))
        let item = try #require(courier.record.instruction(id))
        let device = try RelayDevice(folder: relay, state: state, identity: phone, session: session)
        await device.ready()
        guard case .accepted = await device.send(item, files: []) else {
            Issue.record("not taken")
            return
        }
        let journal = relay.appendingPathComponent(state.kid + "-post-" + id).appendingPathComponent("flight.json")
        try Data("{".utf8).write(to: journal)
        // The answer to the new bytes is lost once: the next attempt repeats them, and is not a new collision.
        HeldRelay.world.withLock { $0.lostAnswers = 1 }
        courier.transport = device
        for _ in 0..<3 {
            await device.reconnected()
            await courier.refresh()
        }
        #expect(courier.record.contains(id, in: .sent))
        #expect(HeldRelay.world.withLock { $0.held.map(\.id) } == [id])
        #expect(try fm.contentsOfDirectory(atPath: courier.record.folder(of: .outbox).path) == [id])
        #expect(!fm.fileExists(atPath: journal.path), "released once written")
    }

    /// An error of the service for one send is that send's.
    ///
    /// For two in a row, it is an outage and stops the round.
    @Test func aServerErrorForOneSendLetsTheOthersGo() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        defer { try? fm.removeItem(at: root) }
        let (session, _, phone, state) = try world()
        let device = try RelayDevice(folder: root, state: state, identity: phone, session: session)
        await device.ready()
        let items = (0..<5).map { Instruction(id: WinkProtocol.makeID(at: Date().addingTimeInterval(Double($0))), text: "\($0)") }
        HeldRelay.world.withLock { $0.broken = [items[0].id] }
        guard case .refused(let alone) = await device.send(items[0], files: []) else {
            Issue.record("not held alone")
            return
        }
        #expect(alone.code == Refusal.Code.retryingAlone)
        #expect(await device.holds(items[0].id))
        guard case .accepted = await device.send(items[1], files: []) else {
            Issue.record("held by another")
            return
        }
        let asked = HeldRelay.world.withLock { $0.requests.count }
        #expect(await device.send(items[0], files: []) == .refused(alone), "its own wait")
        #expect(HeldRelay.world.withLock { $0.requests.count } == asked)

        HeldRelay.world.withLock { $0.broken = Set(items.map(\.id)) }
        _ = await device.send(items[2], files: [])
        #expect(await device.send(items[3], files: []) == .unreachable)
        #expect(await !device.canSend)
        await device.reconnected()
        #expect(await !device.holds(items[0].id))
    }
}
