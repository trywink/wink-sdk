// swift-format-ignore-file: NeverForceUnwrap, NeverUseForceTry
import CryptoKit
import Foundation
import Testing

@testable import Wink

@Suite struct PairingCodeTests {
    @Test(arguments: ["000123", "000 123", "000 • 123", "000-123\n", "٠٠٠١٢٣", "０００１２３"])
    func keepsZerosAndNormalizesPaste(input: String) {
        #expect(PairingCode(input)?.digits == "000123")
    }

    @Test(arguments: ["", "123", "12345", "1234567", "123a456", "WINK1-123456", "12345²"])
    func cannotSubmitMalformedCode(input: String) {
        #expect(PairingCode(input) == nil)
    }

    @Test func editing() {
        #expect(PairingCode.edit("") == "")
        #expect(PairingCode.edit("000 1") == "0001")
        #expect(PairingCode("000 12") == nil)
        #expect(PairingCode("000 123")?.digits == "000123")
        #expect(PairingCode.edit("000 1234") == nil)
        #expect(PairingCode("000 124")?.digits == "000124")
        // The number to compare: whole, cut, and in pairs.
        for number in ["12 34 56 78", "12345678", "12 34 56", "12 34", "12•345"] { #expect(PairingCode.edit(number) == nil) }
        // Time for a seventh digit to arrive before six are taken for a code.
        #expect(PairingCode.pause == .seconds(1))
    }
}

@Suite struct PairingExchangeTests {
    @available(iOS 26, macOS 26, *)
    @Test func rejectsUntrustedEndpoint() throws {
        for address in ["http://localhost", "https://user@example.com", "https://example.com/redirect", "https://example.com?token=1"] {
            #expect(throws: PairingExchange.Failure.self) {
                try PairingExchange(code: PairingCode("012345")!, relay: address)
            }
        }
    }

    @available(iOS 26, macOS 26, *)
    @Test func sharedExamples() throws {
        let examples = try LinkExamples.load()
        for v in examples.links {
            let agreed = try v.agreement()
            #expect(PairingAgreement.commitment(key: v.host.publicKey, nonce: v.host.nonce) == v.commitment)
            #expect(agreed.transcript == v.transcript && agreed.number == v.shown)
            let own = try P384.KeyAgreement.PrivateKey(rawRepresentation: v.device.privateKey)
            #expect(try agreed.reference(v.box, with: own) == v.reference)
            var box = v.box
            box[110] ^= 1
            #expect(throws: PairingExchange.Failure.malformed) { try agreed.reference(box, with: own) }
            #expect(throws: PairingExchange.Failure.malformed) { try agreed.reference(v.box.dropLast(), with: own) }
        }
        for change in examples.changes {
            let shown = try examples.links[0].agreement(origin: change.origin, code: change.code, name: change.name).number
            #expect(shown.replacing(" ", with: "") == change.number && shown != examples.links[0].shown)
        }
        for key in examples.refused.publicKeys { #expect(PairingAgreement.publicKey(key) == nil) }
        for opening in examples.refused.openings {
            #expect(PairingAgreement.commitment(key: opening.publicKey, nonce: opening.nonce) != opening.commitment)
        }
        for address in examples.origins { _ = try PairingExchange(code: PairingCode("012345")!, relay: address.origin) }
    }

    @available(iOS 26, macOS 26, *)
    @Test(arguments: ["Ana’s iPhone\u{200D}", "a\nb", "\u{202E}iPhone", "   ", String(repeating: "é", count: 90), "👩‍👩‍👧"])
    func aNameTheComputerWouldRefuseIsCleaned(name: String) {
        let plain = PairingExchange.plain(name)
        #expect(!plain.isEmpty && plain.utf16.count <= 64)
        let refused: Set<Unicode.GeneralCategory> = [.control, .format, .lineSeparator, .paragraphSeparator]
        let left = plain.unicodeScalars.filter { refused.contains($0.properties.generalCategory) }
        #expect(left.isEmpty)
    }
}

/// docs/vectors/link-3.json, which the relay, the computer and the web read too.
@available(iOS 26, macOS 26, *)
private struct LinkExamples: Decodable {
    struct Side: Decodable { let privateKey, publicKey, nonce: Data }
    struct Link: Decodable {
        let origin, code, name, reference, shown: String
        let host, device: Side
        let commitment, transcript, box: Data
        func agreement(origin: String? = nil, code: String? = nil, name: String? = nil) throws -> PairingAgreement {
            PairingAgreement(
                origin: origin ?? self.origin,
                code: code ?? self.code,
                name: name ?? self.name,
                hostKey: try #require(PairingAgreement.publicKey(host.publicKey)),
                hostNonce: host.nonce,
                deviceKey: try #require(PairingAgreement.publicKey(device.publicKey)),
                deviceNonce: device.nonce
            )
        }
    }
    struct Change: Decodable {
        let origin, code, name: String?
        let number: String
    }
    struct Address: Decodable { let origin: String }
    struct Opening: Decodable { let commitment, publicKey, nonce: Data }
    struct Refused: Decodable {
        let publicKeys: [Data]
        let openings: [Opening]
    }
    let links: [Link], changes: [Change], origins: [Address], refused: Refused

    static func load() throws -> Self {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: root.appendingPathComponent("docs/vectors/link-3.json")))
    }
}

/// The relay and the computer behind it. `trick` answers in their place.
@available(iOS 26, macOS 26, *)
private final class LinkBench: @unchecked Sendable {
    typealias Reply = (Int, [String: Any])
    static let lock = NSLock()
    nonisolated(unsafe) static var benches: [String: LinkBench] = [:]
    let host = "h" + UUID().uuidString.lowercased() + ".example", mac = P384.KeyAgreement.PrivateKey(),
        nonce = Data((0..<32).map { _ in .random(in: 0...255) })
    var reference = "WINK1-" + String(repeating: "A", count: 77)
    private(set) var asked = [String](), claim = [String: Any](), deviceNonce = Data(), shown: String?
    /// Who makes the box, and sends its key with it, instead of the computer.
    var stranger: P384.KeyAgreement.PrivateKey?
    /// Its box is not for the number that was seen, but for the one that its own key would have given.
    var renumbered = false
    /// What becomes of an answer on its way: where it comes from, and what it says.
    var onTheWay: (URL, Data) -> (URL, Data) = { ($0, $1) }
    let trick: (String, Int) -> Reply?
    var origin: String { "https://" + host }

    init(_ trick: @escaping (String, Int) -> Reply? = { _, _ in nil }) {
        self.trick = trick
        Self.lock.withLock { Self.benches[host] = self }
    }

    func show(_ number: String) { Self.lock.withLock { shown = number } }
    func paths() -> [String] { Self.lock.withLock { asked } }

    func reply(_ path: String, _ body: [String: Any]) -> Reply {
        Self.lock.withLock {
            asked.append(path)
            if path == "claim" { claim = body }
            if path == "nonce" { deviceNonce = Data(base64Encoded: body["nonce"] as? String ?? "") ?? Data() }
            if let reply = trick(path, asked.count { $0 == path }) { return reply }
            let key = mac.publicKey.x963Representation
            switch path {
            case "claim":
                return (200, ["ticket": "test", "commitment": PairingAgreement.commitment(key: key, nonce: nonce)!.base64EncodedString()])
            case "peer": return (200, ["publicKey": key.base64EncodedString(), "nonce": nonce.base64EncodedString()])
            case "result":
                let device = PairingAgreement.publicKey(Data(base64Encoded: claim["publicKey"] as! String)!)!
                let maker = stranger ?? mac
                let agreed = [mac, renumbered ? maker : mac].map {
                    PairingAgreement(
                        origin: origin,
                        code: claim["code"] as! String,
                        name: claim["name"] as! String,
                        hostKey: $0.publicKey,
                        hostNonce: nonce,
                        deviceKey: device,
                        deviceNonce: deviceNonce
                    )
                }
                let secret = try! maker.sharedSecretFromKeyAgreement(with: device).hkdfDerivedSymmetricKey(
                    using: SHA256.self,
                    salt: agreed[1].transcript,
                    sharedInfo: Data("Wink Link v3 box".utf8),
                    outputByteCount: 32
                )
                guard agreed[0].number == shown else { return (500, [:]) }
                let box = try! AES.GCM.seal(Data(reference.utf8), using: secret).combined!.base64EncodedString()
                return (200, ["box": box, "publicKey": maker.publicKey.x963Representation.base64EncodedString()])
            default: return (200, [:])
            }
        }
    }

    func resolve(
        life: Duration = .seconds(60),
        wait: Duration = .milliseconds(5),
        confirm: (@Sendable (String) async throws -> Void)? = nil
    ) async throws -> String {
        try await PairingExchange(code: PairingCode("012345")!, relay: origin).resolve(
            model: "iPhone",
            makeSession: {
                let config = URLSessionConfiguration.ephemeral
                config.protocolClasses = [LinkFixture.self]
                return URLSession(configuration: config)
            },
            wait: wait,
            life: life,
            confirm: { number in
                self.show(number)
                try await confirm?(number)
            }
        )
    }

    /// The cancel goes apart, after the error.
    func lastIsCancel() async throws -> Bool {
        for _ in 0..<200 where paths().last != "cancel" { try await Task.sleep(for: .milliseconds(10)) }
        return paths().last == "cancel"
    }
}

@available(iOS 26, macOS 26, *)
private final class LinkFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    private var drip: Timer?
    override func stopLoading() { drip?.invalidate() }
    override func startLoading() {
        let url = request.url!
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while case let n = stream.read(&buffer, maxLength: buffer.count), n > 0 { body += buffer[..<n] }
            stream.close()
        }
        let bench = LinkBench.lock.withLock { LinkBench.benches[url.host()!]! }
        let (status, json) = bench.reply(
            url.path().replacing("/v2/link/", with: "", maxReplacements: 1),
            (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        )
        guard status > 0 else {
            client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
            return
        }
        let (from, data) = bench.onTheWay(url, try! JSONSerialization.data(withJSONObject: json))
        client?.urlProtocol(
            self,
            didReceive: HTTPURLResponse(url: from, statusCode: status == 1 ? 200 : status, httpVersion: nil, headerFields: nil)!,
            cacheStoragePolicy: .notAllowed
        )
        // 1: spaces, a few at a time, so that it is never silent for long. Only after a minute are they too many.
        guard status != 1 else {
            drip = .scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
                self.client?.urlProtocol(self, didLoad: Data(repeating: 32, count: 16))
            }
            return
        }
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }
}

@Suite struct PairingLinkTests {
    @available(iOS 26, macOS 26, *)
    @Test func nothingIsAskedForBeforeThePersonAgrees() async throws {
        let bench = LinkBench()
        let reference = try await bench.resolve { _ in
            try await Task.sleep(for: .milliseconds(150))
            #expect(bench.paths() == ["claim", "nonce", "peer"])
        }
        #expect(reference == bench.reference)
        #expect(bench.paths() == ["claim", "nonce", "peer", "result"])
        #expect(bench.claim["version"] as? Int == 3)
        let pairs = try #require(bench.shown).split(separator: " ")
        #expect(pairs.count == 4 && pairs.allSatisfy { $0.count == 2 })
    }

    @available(iOS 26, macOS 26, *)
    @Test func aRelayThatBreaksItsWordGetsNoNumberShown() async throws {
        let other = P384.KeyAgreement.PrivateKey().publicKey.x963Representation.base64EncodedString()
        let nonce = Data(repeating: 7, count: 32).base64EncodedString()
        var tricks: [(String, [String: Any])] = [
            ("claim", ["ticket": "test"]), ("peer", ["publicKey": other, "nonce": nonce]), ("peer", ["publicKey": other, "nonce": "AAAA"]),
            ("peer", [:]),
        ]
        for length in [0, 3, 31, 33, 64] {
            tricks.append(("claim", ["ticket": "test", "commitment": Data(repeating: 7, count: length).base64EncodedString()]))
        }
        for key in try LinkExamples.load().refused.publicKeys {
            tricks.append(("peer", ["publicKey": key.base64EncodedString(), "nonce": nonce]))
        }
        for (step, answer) in tricks {
            let bench = LinkBench { path, _ in path == step ? (200, answer) : nil }
            await #expect(throws: PairingExchange.Failure.self) { try await bench.resolve() }
            #expect(bench.shown == nil && !bench.paths().contains("result"))
            // Without a promise the relay is told nothing: its nonce would let the computer's values be chosen after it.
            #expect(bench.paths().contains("nonce") == (step == "peer"))
            #expect(try await bench.lastIsCancel())
        }
        for opening in try LinkExamples.load().refused.openings {
            let bench = LinkBench { path, _ in
                path == "claim"
                    ? (200, ["ticket": "test", "commitment": opening.commitment.base64EncodedString()])
                    : path == "peer"
                        ? (200, ["publicKey": opening.publicKey.base64EncodedString(), "nonce": opening.nonce.base64EncodedString()]) : nil
            }
            await #expect(throws: PairingExchange.Failure.unverified) { try await bench.resolve() }
            #expect(bench.shown == nil)
        }
    }

    /// From another address, with no end, or without sense: none of them is an answer.
    @available(iOS 26, macOS 26, *)
    @Test func whatIsNotAnAnswerOfTheRelayEndsIt() async throws {
        let changes: [(URL, Data) -> (URL, Data)] = [
            { (URL(string: "https://elsewhere.example" + $0.path())!, $1) },
            { ($0, $1 + Data(repeating: 32, count: 4096)) },
            { ($0, Data("<p>".utf8) + $1) },
        ]
        for change in changes {
            let bench = LinkBench()
            bench.onTheWay = { $0.lastPathComponent == "peer" ? change($0, $1) : ($0, $1) }
            await #expect(throws: PairingExchange.Failure.malformed) { try await bench.resolve() }
            #expect(bench.shown == nil && !bench.paths().contains("result"))
            #expect(try await bench.lastIsCancel())
        }
    }

    /// The number proves something only if nobody could know this side's key and nonce before.
    @available(iOS 26, macOS 26, *)
    @Test func eachTimeWithAKeyAndANonceOfItsOwn() async throws {
        let first = LinkBench()
        let second = LinkBench()
        for bench in [first, second] { #expect(try await bench.resolve() == bench.reference) }
        #expect(first.deviceNonce.count == 32 && first.deviceNonce != second.deviceNonce)
        #expect(first.claim["publicKey"] as? String != second.claim["publicKey"] as? String)
    }

    /// The box has to be for the number that was seen, whatever key comes with it.
    @available(iOS 26, macOS 26, *)
    @Test(arguments: [false, true]) func aBoxFromAnotherKeyIsNotOpened(renumbered: Bool) async throws {
        let bench = LinkBench()
        bench.stranger = P384.KeyAgreement.PrivateKey()
        bench.renumbered = renumbered
        await #expect(throws: PairingExchange.Failure.malformed) { try await bench.resolve() }
        #expect(try await bench.lastIsCancel())
    }

    /// Sealed as it should be, with something else inside.
    @available(iOS 26, macOS 26, *)
    @Test func aBoxWithoutAnInvitationIsNotTaken() async throws {
        for text in ["WINK1-" + String(repeating: "A", count: 78), String(repeating: "?", count: 83)] {
            let bench = LinkBench()
            bench.reference = text
            await #expect(throws: (any Error).self) { try await bench.resolve() }
            #expect(try await bench.lastIsCancel())
        }
    }

    @available(iOS 26, macOS 26, *)
    @Test func whatTheRelaySaysOfTheCode() async throws {
        for (status, error, failure) in [
            (400, "outdated", PairingExchange.Failure.outdated), (400, "malformed", .invalidCode), (403, "denied", .refused),
            (404, "unknown", .invalidCode), (409, "claimed", .claimed), (409, "other_address", .otherAddress), (410, "expired", .expired),
            (410, "cancelled", .cancelled), (429, "rate_limited", .unavailable), (503, "unavailable", .unavailable),
            (405, "method", .malformed),
        ] {
            let bench = LinkBench { path, _ in path == "claim" ? (status, ["error": error]) : nil }
            await #expect(throws: failure) { try await bench.resolve() }
            #expect(bench.paths() == ["claim"], "one code, one attempt")
        }
        for ticket in ["", String(repeating: "t", count: 2049)] {
            let bench = LinkBench { path, _ in
                path == "claim" ? (200, ["ticket": ticket, "commitment": Data(repeating: 7, count: 32).base64EncodedString()]) : nil
            }
            await #expect(throws: PairingExchange.Failure.malformed) { try await bench.resolve() }
            #expect(bench.paths() == ["claim"])
        }
        let bench = LinkBench { path, _ in path == "result" ? (410, ["error": "cancelled"]) : nil }
        await #expect(throws: PairingExchange.Failure.cancelled) { try await bench.resolve() }
        try await Task.sleep(for: .milliseconds(200)) // a cancel would go apart, after the error
        #expect(bench.paths().last == "result")
    }

    @available(iOS 26, macOS 26, *)
    @Test func aBriefOutageDoesNotEndIt() async throws {
        let failures = ["nonce": [0, 503], "peer": [202, 0, 429, 202], "result": [202, 0, 0, 429, 503, 202]]
        let bench = LinkBench { path, turn in failures[path].flatMap { turn <= $0.count ? ($0[turn - 1], [:]) : nil } }
        #expect(try await bench.resolve() == bench.reference)
        #expect(bench.paths().count == 16) // each step, and once more for each failure
    }

    @available(iOS 26, macOS 26, *)
    @Test func cancellingTellsTheRelay() async throws {
        for after in [false, true] {
            let bench = LinkBench { path, _ in path == "result" ? (202, [:]) : nil }
            let run = Task { try await bench.resolve { _ in if !after { try await Task.sleep(for: .seconds(30)) } } }
            for _ in 0..<500 where after ? !bench.paths().contains("result") : bench.shown == nil {
                try await Task.sleep(for: .milliseconds(10))
            }
            run.cancel()
            await #expect(throws: (any Error).self) { try await run.value }
            #expect(try await bench.lastIsCancel())
            #expect(bench.paths().contains("result") == after)
        }
    }

    @available(iOS 26, macOS 26, *)
    @Test func aCodeThatExpiresWithTheNumberInSight() async throws {
        let bench = LinkBench()
        let start = ContinuousClock.now
        await #expect(throws: PairingExchange.Failure.expired) {
            try await bench.resolve(life: .seconds(4)) { _ in try await Task.sleep(for: .seconds(30)) }
        }
        #expect(ContinuousClock.now - start < .seconds(15), "it is not the person who ends it")
        #expect(bench.shown != nil && !bench.paths().contains("result"))
        #expect(try await bench.lastIsCancel())
    }

    @available(iOS 26, macOS 26, *)
    @Test func aCodeThatExpiresWhileTheRelayAnswersOrTheComputerIsAwaited() async throws {
        let start = ContinuousClock.now
        for (step, status, life) in [("claim", 1, 5), ("peer", 202, 2)] {
            let bench = LinkBench { path, _ in path == step ? (status, [:]) : nil }
            await #expect(throws: PairingExchange.Failure.expired) { try await bench.resolve(life: .seconds(life), wait: .seconds(60)) }
            #expect(bench.shown == nil)
        }
        #expect(ContinuousClock.now - start < .seconds(30), "nothing waits for longer than the code lasts")
        // A request has whole seconds. With less than one left, nothing is asked.
        let late = LinkBench()
        await #expect(throws: PairingExchange.Failure.expired) { try await late.resolve(life: .milliseconds(900)) }
        #expect(late.paths().isEmpty)
    }

    /// Closed before it starts, a no to the number, and closed just as the person agrees.
    @available(iOS 26, macOS 26, *)
    @Test func withoutAYesNothingMoreIsAsked() async throws {
        let early = LinkBench()
        await #expect(throws: CancellationError.self) {
            try await Task {
                withUnsafeCurrentTask { $0?.cancel() }
                return try await early.resolve()
            }.value
        }
        #expect(early.paths().isEmpty)
        for agrees in [false, true] {
            let bench = LinkBench()
            let run = Task {
                try await bench.resolve { _ in
                    guard agrees else { throw CancellationError() }
                    while !Task.isCancelled { try? await Task.sleep(for: .milliseconds(10)) }
                }
            }
            for _ in 0..<3000 where bench.shown == nil { try await Task.sleep(for: .milliseconds(10)) }
            if agrees { run.cancel() }
            await #expect(throws: CancellationError.self) { try await run.value }
            #expect(try await bench.lastIsCancel())
            #expect(bench.shown != nil && !bench.paths().contains("result"))
        }
    }
}

@Suite struct WeeklyUsageTests {
    private let resetAt = Date(timeIntervalSince1970: 1_800_000_000)

    private func usage(media: Int?, messages: Int, limit: Int = 700) -> WeeklyUsage? {
        WeeklyUsage(RelayAnswer.Usage(media: media, mediaLimit: 350, messages: messages, limit: limit, resetAt: resetAt))
    }

    @Test func remainingAllowanceClampsEachBucketBeforeCombining() throws {
        for (usedMedia, usedText, leftMedia, leftText, percent) in [
            (0, 0, 350, 700, "100%"), (35, 426, 315, 274, "56%"),
            (349, 700, 1, 0, "<1%"), (350, 699, 0, 1, "<1%"),
            (350, 700, 0, 0, "0%"), (950, 0, 0, 700, "66%"),
            (0, 980, 350, 0, "33%"), (500, 800, 0, 0, "0%"),
        ] {
            let value = try #require(usage(media: usedMedia, messages: usedText))
            #expect(value.mediaRemaining == leftMedia)
            #expect(value.textRemaining == leftText)
            #expect(value.remainingPercent == percent)
        }
    }

    @Test func weeklyUsageShowsOnlyFreshCounts() throws {
        let half = try #require(usage(media: 175, messages: 350))
        #expect(half.remainingPercent == "50%" && half.mediaRemaining == 175 && half.textRemaining == 350)
        #expect(half.isCurrent(at: resetAt.addingTimeInterval(-604_800)))
        #expect(!half.isCurrent(at: resetAt.addingTimeInterval(-604_801)))
        #expect(!half.isCurrent(at: resetAt))
        #expect(usage(media: 175, messages: 701)?.textRemaining == 0)
        #expect(usage(media: 175, messages: 701, limit: 720)?.messages == 701)
        #expect(usage(media: 1, messages: 0, limit: 720)?.remainingPercent == "99%")
        #expect(usage(media: -1, messages: 0, limit: 720) == nil)
        #expect(usage(media: nil, messages: 0, limit: 720) == nil)
    }
}

@Suite struct SharedAliasTests {
    @Test func onlyAcceptsOwnDeviceAndChannel() throws {
        let id = String(repeating: "a", count: 32)
        let channel = String(repeating: "b", count: 32)
        let own = DeviceAliases.Entry(id: id, alias: "Phone", revision: 1)
        let account = DeviceAliases.Entry(id: nil, alias: "Team", revision: 0)
        let answer = RelayAnswer.Aliases(channel: channel, account: account, devices: [own])
        #expect(DeviceAliases(answer, channel: channel, deviceID: id)?.device == own)
        #expect(DeviceAliases(answer, channel: id, deviceID: id) == nil)
        #expect(DeviceAliases(answer, channel: channel, deviceID: channel) == nil)
        let twice = RelayAnswer.Aliases(channel: channel, account: account, devices: [own, own])
        #expect(DeviceAliases(twice, channel: channel, deviceID: id) == nil)
        let impossible = DeviceAliases.Entry(id: id, alias: "Old", revision: -1)
        let wrong = RelayAnswer.Aliases(channel: channel, account: account, devices: [impossible])
        #expect(DeviceAliases(wrong, channel: channel, deviceID: id) == nil)
    }
}
