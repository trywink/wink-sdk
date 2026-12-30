import Foundation
import Synchronization
import WinkProtocol
import WinkSealed

@testable import Wink

@available(macOS 26, iOS 26, *)
extension RelayDevice {
    /// A signal that arrived `age` ago, from a computer whose clock is `clock` seconds from this one's.
    func simulatePresence(age: TimeInterval, clock: TimeInterval = 0) {
        let heard = Date().addingTimeInterval(-age)
        let at = heard.addingTimeInterval(clock)
        state.presence = at
        state.attendance = .init(at: at, attended: true, heard: heard)
    }

    func waitForCapabilities(missing: Bool, receive: @escaping @Sendable (String) async -> Void) {
        if missing {
            state.presence = nil
            state.attendance = nil
        } else {
            simulatePresence(age: 86_401, clock: 86_401)
        }
        writeControl = { _, text in await receive(text) }
    }

    func enableMediaFixture() {
        isEnrolled = true
        token = "fixture"
        expiry = .distantFuture
    }
}

/// No requests leave this session.
///
/// Keep the actual reservation and envelope bodies.
@available(macOS 26, iOS 26, *)
final class MediaFixture: URLProtocol, @unchecked Sendable {
    struct Calls {
        var requests: [String] = []
        var reservations: [Data] = []
        var envelopes: [Data] = []
        var rejection: String?
        var rejectEnvelopes = 0
        var rejectCompletion = false
        var quota = false
        var sendDenials: [(Int, String)] = []
        var partDenial: (Int, String)?
        var sameOrigin = false
    }
    static let calls = Mutex(Calls())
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

    override func startLoading() {
        guard let url = request.url else { return }
        let endpoint = url.deletingLastPathComponent().lastPathComponent == "envelopes" ? "envelope" : url.lastPathComponent
        let route = (request.httpMethod ?? "") + " " + endpoint
        Self.calls.withLock { $0.requests.append(route) }
        var status = 200
        var json = "{}"
        switch route {
        case "POST files":
            let data = body
            let (index, rejection) = Self.calls.withLock {
                $0.reservations.append(data)
                return ($0.reservations.count, $0.rejection)
            }
            if let rejection {
                status = rejection == "invalid_media" ? 400 : 413
                json = #"{"error":"\#(rejection)","retryAt":4102444800000}"#
            } else {
                let id = String(format: "%032x", index)
                status = 201
                let declaration = try? JSONDecoder().decode(RelayDevice.Declaration.self, from: data)
                let size = declaration?.size ?? 0
                let urls = Array(repeating: #""https://parts.invalid/part""#, count: (size + 5_242_879) / 5_242_880)
                let parts =
                    Self.calls.withLock { $0.quota || $0.sameOrigin } ? #""https://relay.invalid/part""# : urls.joined(separator: ",")
                json = #"{"id":"\#(id)","partSize":5242880,"parts":[\#(parts)]}"#
            }
        case "GET session":
            json = #"{"challenge":"AAAAAAAAAAAAAAAAAAAAAA"}"#
        case "POST session":
            json = #"{"token":"fresh","expires":4102444800000,"state":"enrolled"}"#
        case "PUT part":
            if let refusal = Self.calls.withLock({ $0.partDenial }) {
                status = refusal.0
                json = #"{"error":"\#(refusal.1)","retryAt":4102444800000}"#
            } else if Self.calls.withLock({ $0.quota }) {
                status = 429
                json = #"{"error":"file_budget","message":"daily byte budget exhausted"}"#
            }
        case "GET upload":
            status = 400
            json = #"{"error":"invalid_media"}"#
        case "POST complete":
            if Self.calls.withLock({ state in
                defer { state.rejectCompletion = false }
                return state.rejectCompletion
            }) {
                status = 400
                json = #"{"error":"invalid_media"}"#
            } else {
                status = 204
            }
        case "POST envelopes", "PUT envelope":
            let data = body
            let reject = Self.calls.withLock { state in
                state.envelopes.append(data)
                guard state.rejectEnvelopes > 0 else { return false }
                state.rejectEnvelopes -= 1
                return true
            }
            if let refusal = Self.calls.withLock({ state -> (Int, String)? in
                guard !state.sendDenials.isEmpty else { return nil }
                return state.sendDenials.removeFirst()
            }) {
                status = refusal.0
                json = #"{"error":"\#(refusal.1)","retryAt":4102444800000}"#
            } else if reject {
                status = 400
                json = #"{"error":"invalid_media"}"#
            } else {
                let id = (try? Envelope(data))?.id ?? ""
                json = #"{"id":"\#(id)","expires":4102444800000}"#
            }
        default:
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let headers = ["ETag": "fixture"]
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if status != 204 { client?.urlProtocol(self, didLoad: Data(json.utf8)) }
        client?.urlProtocolDidFinishLoading(self)
    }
}
