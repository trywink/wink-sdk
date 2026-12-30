import Foundation

/// What a pairing asks of Wink Cloud, within the time that the code lasts.
///
/// It checks nothing of what the computer says: `PairingExchange` does, in its order.
@available(iOS 26, macOS 26, *)
struct PairingRelay {
    typealias Failure = PairingExchange.Failure

    enum Path: String { case claim, nonce, peer, result, cancel }

    struct Message: Encodable {
        var version: Int?
        var code: String?
        var name: String?
        var publicKey: Data?
        var ticket: String?
        var nonce: Data?
    }

    struct Answer: Decodable {
        var ticket: String?
        var commitment: Data?
        var publicKey: Data?
        var nonce: Data?
        var box: Data?
        var error: String?
    }

    /// The longest time that a request waits for a byte, in seconds.
    private static let requestTimeout: TimeInterval = 15
    private static let maximumAnswerByteCount = 4096

    let session: URLSession
    let origin: String
    /// How long to wait before the same thing is asked again.
    let wait: Duration
    let deadline: ContinuousClock.Instant
}

// MARK: - Asking

@available(iOS 26, macOS 26, *)
extension PairingRelay {
    /// Asks for something until Wink Cloud has it.
    ///
    /// A cut of the network, or of Wink Cloud for a moment, does not end it: the code is good until Wink Cloud says otherwise or the user
    /// goes away.
    func answer(_ path: Path, _ message: Message) async throws -> Answer {
        var pause = wait
        while true {
            do {
                if let answer = try await post(path, message) { return answer }
                pause = wait
            } catch let error where Self.isPassing(error) {
                try Task.checkCancellation()
                pause = min(wait * 7.5, pause * 2)
            }
            try await Task.sleep(until: min(deadline, .now + pause))
        }
    }

    /// Asks for something once.
    ///
    /// - Returns: The answer, or nil when Wink Cloud does not have it yet.
    func post(_ path: Path, _ message: Message) async throws -> Answer? {
        try Task.checkCancellation()
        var request = try request(path, message)
        let remaining = (deadline - .now).components.seconds
        guard remaining > 0 else { throw Failure.expired }
        request.timeoutInterval = min(Self.requestTimeout, TimeInterval(remaining))

        let data: Data
        let status: Int
        do {
            (data, status) = try await load(request)
        } catch {
            throw ContinuousClock.now >= deadline ? Failure.expired : error
        }
        try Task.checkCancellation()
        guard .now < deadline else { throw Failure.expired }
        guard status != 202 else { return nil }

        let answer = try? JSONDecoder().decode(Answer.self, from: data)
        guard status == 200 else { throw Self.failure(status, answer?.error) }
        guard let answer else { throw Failure.malformed }
        return answer
    }

    /// Says that this device stopped, and waits for nothing.
    func cancel(_ ticket: String, in session: URLSession) {
        guard let request = try? request(.cancel, Message(ticket: ticket)) else { return }
        Task.detached {
            _ = try? await session.data(for: request)
            session.finishTasksAndInvalidate()
        }
    }

    private static func isPassing(_ error: any Error) -> Bool {
        error as? Failure == .unavailable || error is URLError
    }
}

// MARK: - A request and its answer

@available(iOS 26, macOS 26, *)
extension PairingRelay {
    private func request(_ path: Path, _ message: Message) throws -> URLRequest {
        guard let url = URL(string: origin + "/v2/link/" + path.rawValue) else { throw Failure.unavailable }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Self.requestTimeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(message)
        return request
    }

    /// Loads an answer, which must come from the same address and be short.
    private func load(_ request: URLRequest) async throws -> (data: Data, status: Int) {
        let (bytes, response) = try await session.bytes(for: request)
        guard let response = response as? HTTPURLResponse, response.url == request.url else { throw Failure.malformed }

        var data = Data()
        for try await byte in bytes {
            guard data.count < Self.maximumAnswerByteCount else { throw Failure.malformed }
            data.append(byte)
        }
        return (data, response.statusCode)
    }

    private static func failure(_ status: Int, _ code: String?) -> Failure {
        switch (status, code) {
        case (400, "outdated"): .outdated
        case (409, "claimed"): .claimed
        case (409, "other_address"): .otherAddress
        case (410, "cancelled"): .cancelled
        case (410, _): .expired
        case (403, _): .refused
        case (404, _), (400, _): .invalidCode
        case (429, _), (500..., _): .unavailable
        default: .malformed
        }
    }
}
