// swift-format-ignore-file: NeverForceUnwrap
import Foundation
import Synchronization
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

@available(macOS 26, iOS 26, *)
private final class FixtureProtocol: URLProtocol, @unchecked Sendable {
    static let posts = Mutex(0)
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let url = request.url!
        let status: Int
        let json: String
        switch (request.httpMethod, url.lastPathComponent) {
        case ("GET", "session"):
            (status, json) = (200, #"{"challenge":"AAAAAAAAAAAAAAAAAAAAAA"}"#)
        case ("POST", "session"):
            (status, json) = (200, #"{"token":"fixture","expires":4102444800000,"state":"enrolled"}"#)
        case ("GET", "envelopes"):
            (status, json) = (200, #"{"envelopes":[]}"#)
        case ("POST", "envelopes"):
            if Self.posts.withLock({
                $0 += 1
                return $0
            }) == 1 {
                client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
                return
            }
            (status, json) = (409, #"{"error":"id_taken"}"#)
        case ("DELETE", _):
            (status, json) = (410, #"{"error":"unknown"}"#)
        case ("POST", "files"):
            (status, json) = (
                200, #"{"id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","parts":["https://storage.example/part"],"partSize":5242880}"#
            )
        case ("PUT", "part"):
            (status, json) = (200, "{}")
        case ("POST", "complete"):
            (status, json) = (404, #"{"error":"unknown"}"#)
        default:
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["ETag": "part"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

@available(macOS 26, iOS 26, *)
@MainActor func offlineRelay(upload: Bool) async throws {
    let root = testFolder.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [FixtureProtocol.self]
    let session = URLSession(configuration: config)
    defer { session.cancelAll() }
    let host = try Identity()
    let phone = try Identity()
    let state = RelayState(
        origin: "https://relay.example",
        channel: Data(count: 16),
        kid: phone.keys.kid.relayHex,
        signing: host.keys.signing,
        receiving: host.keys.receiving
    )
    let device = try RelayDevice(folder: root, state: state, identity: phone, session: session)
    try await device.authorize()
    await device.poll()
    #expect(await device.isOnline)
    if upload {
        let file = root.appendingPathComponent("capture.png")
        try Data([1]).write(to: file)
        do {
            let prepared = try await device.prepareUpload(of: file, contentType: "image/png", in: root)
            _ = try await device.upload(prepared)
            Issue.record("expired upload accepted")
        } catch let error as URLError { #expect(error.code == .resourceUnavailable) }
        #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent("parts.json").path))
        let missing = Instruction(text: "missing", attachments: [.init(name: "a.png", contentType: "image/png", size: 1)])
        #expect(await device.send(missing, files: []) == .refused(.init(.cannotSeal)))
    } else {
        FixtureProtocol.posts.withLock { $0 = 0 }
        let item = Instruction(text: "retry")
        #expect(await device.submit(item, files: [], isEdit: false) == .unreachable)
        let record = root.appendingPathComponent(state.kid + "-post-" + item.id + "/flight.json")
        let flight = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: record))
        #expect(flight.wire != nil)
        switch await device.submit(item, files: [], isEdit: false) {
        case .newID: break
        default: Issue.record("a confirmed 409 on replay must request a fresh id")
        }
        #expect(FixtureProtocol.posts.withLock { $0 } == 2)
        #expect(await device.withdraw(item.id) == .gone)
    }
}
