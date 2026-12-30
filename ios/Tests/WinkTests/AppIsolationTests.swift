// swift-format-ignore-file: NeverForceUnwrap
import Foundation
import Synchronization
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

/// Answers with the invitation and nothing else, and writes down what was asked.
@available(macOS 26, iOS 26, *)
private final class InvitationOnly: URLProtocol, @unchecked Sendable {
    static let invitation = Mutex(Data())
    static let requests = Mutex([String]())
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let isInvitation = url.path.contains("/invitations/")
        Self.requests.withLock { $0.append(request.httpMethod! + " " + (isInvitation ? "invitation" : url.lastPathComponent)) }
        guard isInvitation else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: [:])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.invitation.withLock { $0 })
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// Two apps of one computer, each on its channel.
@Suite(.serialized) @MainActor struct AppIsolationTests {
    @available(macOS 26, iOS 26, *)
    private struct App {
        let root: URL, channel: Data, phone: Identity, courier: Courier, device: RelayDevice
        var link: URL { root.appendingPathComponent(".relay") }
        var keys: RelayKeys { RelayKeys(save: { _, _ in }, read: { [phone] _ in phone.seeds }) }

        @MainActor init(_ name: String, in folder: URL, channel byte: UInt8, host: Identity) async throws {
            root = folder.appendingPathComponent(name)
            channel = Data(repeating: byte, count: 16)
            phone = try Identity()
            courier = Courier(folder: root)
            let link = root.appendingPathComponent(".relay")
            try FileManager.default.createDirectory(at: link, withIntermediateDirectories: true)
            device = try RelayDevice(
                folder: link,
                state: RelayState(
                    origin: "https://relay.example",
                    channel: channel,
                    kid: phone.keys.kid.relayHex,
                    signing: host.keys.signing,
                    receiving: host.keys.receiving
                ),
                identity: phone
            )
            try await device.install(keys)
        }
        @MainActor func reply(to id: String) -> String? {
            courier.record.data(of: id, in: .done).map { String(decoding: $0, as: UTF8.self) }
        }
    }

    @Test func theSameTaskInTwoAppsKeepsItsTextFilesAndRepliesApart() async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let folder = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let host = try Identity()
        let id = WinkProtocol.makeID()
        let a = try await App("a", in: folder, channel: 1, host: host)
        let b = try await App("b", in: folder, channel: 2, host: host)
        for (app, text) in [(a, "only A"), (b, "only B")] {
            let box = app.courier.record.file(id, in: .outbox)
            try FileManager.default.createDirectory(at: box, withIntermediateDirectories: true)
            try Data(text.utf8).write(to: box.appendingPathComponent("same.txt"))
            let task = Instruction(id: id, text: text, attachments: [.init(name: "same.txt", contentType: "text/plain", size: 6)])
            try WinkProtocol.encoder().encode(task).write(to: box.appendingPathComponent(Layout.manifest))
            await app.device.foreground(false)
            await app.device.connect { app.courier.take($0) }
        }
        func receipt(_ channel: Data, _ to: Identity, _ reply: String) throws -> Data {
            try host.seal(
                WinkProtocol.encoder().encode(Receipt(id: id, state: .done, reply: reply)),
                kind: .receipt,
                state: 2,
                channel: channel,
                id: WinkProtocol.makeID(),
                about: id,
                recipients: [to.keys]
            )
        }
        // The same computer signs all of it: another channel's receipt, and one for the other app's key, are not A's.
        try await a.device.keep(receipt(b.channel, a.phone, "another channel"), number: 1)
        try await a.device.keep(receipt(a.channel, b.phone, "another recipient"), number: 2)
        #expect(a.reply(to: id) == nil)
        try await a.device.keep(receipt(a.channel, a.phone, "reply A"), number: 3)
        #expect(a.reply(to: id) == "reply A" && b.reply(to: id) == nil)
        try await b.device.keep(receipt(b.channel, b.phone, "reply B"), number: 1)
        #expect(a.reply(to: id) == "reply A" && b.reply(to: id) == "reply B")

        for (app, text, after) in [(a, "only A", UInt64(3)), (b, "only B", 1)] {
            let restored = try RelayDevice.restore(app.link, keys: app.keys)
            let state = await restored.state
            #expect(state.channel == app.channel && state.after == after && state.kid == app.phone.keys.kid.relayHex)
            let task = try #require(Courier(folder: app.root).record.instruction(id))
            #expect(task.text == text)
            #expect(try Data(contentsOf: #require(app.courier.record.files(of: task).first)) == Data(text.utf8))
        }
    }

    /// Refused before anything is asked of the relay, and what the app has stays byte for byte.
    @Test(arguments: ["channel", "computer"]) func whilePairedAnotherIsRefusedBeforeItEnrols(_ other: String) async throws {
        guard #available(macOS 26, iOS 26, *) else { return }
        let folder = testFolder.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let host = try Identity()
        let app = try await App("a", in: folder, channel: 1, host: host)
        let saved = app.link.appendingPathComponent("device.json")
        let before = try Data(contentsOf: saved)
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [InvitationOnly.self]
        let session = URLSession(configuration: config)
        defer { session.cancelAll() }
        let now = UInt64(Date().timeIntervalSince1970 * 1000)
        let invitation = try (other == "computer" ? Identity() : host)
            .invite(channel: other == "channel" ? Data(repeating: 2, count: 16) : app.channel, now: now, expires: now + 3_600_000)
        InvitationOnly.invitation.withLock { $0 = invitation.bytes }
        InvitationOnly.requests.withLock { $0 = [] }
        await #expect(throws: PairingRefusal.stillPaired) {
            try await RelayDevice.pair(
                invitation.reference.text,
                address: "https://relay.example",
                name: "A",
                folder: app.link,
                keys: app.keys,
                session: session
            )
        }
        #expect(InvitationOnly.requests.withLock { $0 } == ["GET invitation"])
        #expect(try Data(contentsOf: saved) == before)
    }
}
