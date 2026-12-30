import Foundation
import WinkProtocol

/// A request that Wink Cloud refused (docs/PROTOCOL.md#errors).
struct RelayFailure: Error {
    /// How far apart two clocks may be, in seconds.
    static let clockTolerance: TimeInterval = 10 * 60

    let status: Int
    let code: String
    /// The limit that was reached.
    var cap: SendCap?
    var retryAt: Date?
    /// The time by Wink Cloud's clock.
    var now: Date?

    /// Whether it was Wink Cloud that failed, which decides nothing.
    var isOfTheService: Bool { status >= 500 }

    var isAccountBlock: Bool {
        (status == 403 && code == "inactive") || (status == 429 && code == "suspended")
    }

    /// Checks that an answer is not a refusal.
    ///
    /// - Throws: A ``RelayFailure`` with what the refusal says.
    static func check(_ response: URLResponse, _ body: Data) throws {
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard !(200...299).contains(response.statusCode) else { return }
        let refused = try? RelayAnswer.decode(RelayAnswer.Refused.self, from: body)
        var retry = refused?.retryAt
        if response.statusCode == 429, let raw = response.value(forHTTPHeaderField: "Retry-After"),
            let seconds = Int(raw), (1...604800).contains(seconds)
        {
            retry = max(retry ?? .distantPast, Date().addingTimeInterval(TimeInterval(seconds)))
        }
        throw RelayFailure(
            status: response.statusCode,
            code: refused?.error ?? "unknown_response",
            cap: refused?.cap.flatMap(SendCap.init(rawValue:)),
            retryAt: retry,
            now: refused?.now
        )
    }
}

// MARK: - What it means for a message

extension RelayFailure {
    /// Says how a send, an edit or a withdrawal went that was refused so.
    ///
    /// - Parameters:
    ///   - isEdit: Whether it was an edit or a withdrawal of what went before.
    ///   - mayHaveArrived: Whether an earlier attempt may have been taken.
    /// - Returns: The outcome, which is a refusal unless the code means something else.
    func outcome(isEdit: Bool, mayHaveArrived: Bool) -> Outcome {
        if isOfTheService || status == 401 { return .unreachable }
        // A block belongs to the account. Keep the pending flight, including its original id and bytes.
        if isAccountBlock { return .unreachable }
        if let mediaError = Refusal.MediaError(rawValue: code) { return .refused(mediaError.refusal) }
        switch code {
        case "file_budget" where status == 429:
            return .refused(Refusal(.overCap, code: code, retryAt: retryAt ?? Self.nextMidnight, cap: .files))
        case "not_waiting":
            return .taken
        case "unknown" where isEdit, "bad_file" where !isEdit:
            return .gone
        case "id_taken" where !isEdit && status == 409:
            // The same bytes are accepted again, so this is another sender's.
            return .newID(clockOffset: nil)
        case "bad_time":
            guard !isEdit, !mayHaveArrived, status == 400, let offset = clockOffset, abs(offset) > Self.clockTolerance else { return .gone }
            return .newID(clockOffset: offset)
        default:
            return .refused(Refusal(reason, code: code, retryAt: retryAt, cap: cap))
        }
    }

    private var reason: Refusal.Reason {
        switch code {
        case "too_many_open": .tooManyOpen
        case "over_cap": cap == .space ? .tooManyOpen : .overCap
        case "too_large": .tooLarge
        case "inactive": .notActive
        case "not_enrolled", "revoked": .notPaired
        default: .other
        }
    }

    /// How far ahead of this device's clock Wink Cloud's is.
    private var clockOffset: TimeInterval? { now?.timeIntervalSinceNow }

    /// When the files of the day begin again.
    private static var nextMidnight: Date {
        let day: TimeInterval = 24 * 3600
        let today = floor(Date().timeIntervalSince1970 / day)
        return Date(timeIntervalSince1970: (today + 1) * day)
    }
}

// MARK: - What it means for an identifier

extension RelayFailure {
    /// How long Wink Cloud remembers what it took, at the least, in seconds.
    private static let shortestMemory: TimeInterval = 24 * 3600

    /// Returns how a send ended whose identifier Wink Cloud will never take, or nil when it was not that.
    ///
    /// - Parameter isFirstPost: Whether nothing went before with that identifier.
    /// - Returns: The outcome, after which that identifier does not go again.
    func finalOutcome(isFirstPost: Bool) -> Outcome? {
        if isOfTheService || status == 401 { return nil }
        guard code == "id_too_old" else { return status == 422 ? .gone : nil }
        guard status == 422, isFirstPost else { return .gone }
        var refusal = Refusal(.idTooOld, code: code)
        refusal.resendOffset = clockOffset
        return .refused(refusal)
    }

    /// Returns how far ahead of this device's clock Wink Cloud's is, when it refused an identifier as too old and surely never took it.
    ///
    /// Wink Cloud counts from when it takes a task, however long ago it was written, so one that it never had goes again with a new
    /// identifier. It remembers what it took for a day at least: an identifier younger than that was never taken.
    ///
    /// - Parameters:
    ///   - id: The identifier.
    ///   - isFirstPost: Whether nothing went before with it.
    /// - Returns: The difference in seconds, or nil when it may have been taken.
    func clockOffset(ifNeverTaken id: String, isFirstPost: Bool) -> TimeInterval? {
        guard status == 422, code == "id_too_old", let now, let time = WinkProtocol.time(of: id) else { return nil }
        let age = now.timeIntervalSince(time)
        let isRemembered = age < Self.shortestMemory - Self.clockTolerance
        return age > Self.clockTolerance && (isFirstPost || isRemembered) ? clockOffset : nil
    }
}

extension URLError {
    /// Whether the connection was never made, and so nothing left this device.
    var isBeforeSending: Bool {
        let codes: Set<URLError.Code> = [
            .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff,
            .callIsActive,
        ]
        return codes.contains(code)
    }
}
