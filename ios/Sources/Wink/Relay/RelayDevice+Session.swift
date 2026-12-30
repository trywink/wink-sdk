import Foundation
import WinkProtocol
import WinkSealed

/// The session with Wink Cloud: how it opens, and how the pairing ends (docs/SEALED-FORMAT.md#sessions).
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// How long before a token ends another one is asked for, in seconds.
    private static let tokenMargin: TimeInterval = 10

    /// Opens a session unless there is one.
    ///
    /// Who asks while it opens waits for it.
    ///
    /// - Throws: Why it could not be opened.
    func authorize(recheck: Bool = false) async throws {
        guard !state.revoked, isActive else { throw URLError(.cancelled) }
        guard recheck || blockedUntil <= Date() else { throw RelayFailure(status: 429, code: "suspended", retryAt: blockedUntil) }
        if token != nil, expiry > Date().addingTimeInterval(Self.tokenMargin) { return }
        if let authorizing { return try await authorizing.value }
        let task = Task { try await self.signIn(recheck: recheck) }
        authorizing = task
        defer { authorizing = nil }
        try await task.value
    }

    /// Enters the channel if it has not, and then signs the challenge of a new session.
    private func signIn(recheck: Bool) async throws {
        let revision = accessRevision
        if let enrolment = state.enrolment {
            try await enrol(with: enrolment)
            state.enrolment = nil
            try persist()
        }
        guard let challenge = try await askForSession(.get, recheck: recheck).challenge else { throw SealError.badChallenge }
        guard revision == accessRevision else { throw URLError(.cancelled) }
        let proof = try identity.session(channel: state.channel, address: state.origin, challenge: Data(relay64: challenge))
        let answer = try await askForSession(.post, .sealed(proof), recheck: recheck)
        isOutdated = false
        guard !state.revoked, revision == accessRevision else { throw URLError(.cancelled) }
        guard !recheck || answer.state == "enrolled" else { throw URLError(.userAuthenticationRequired) }
        try accept(answer)
        isEnrolled = answer.state == "enrolled"
        if isEnrolled { confirmTools() }
        if blockedUntil != .distantPast {
            state.blockedUntil = nil
            try? persist()
            backoff.end()
            _ = await sink?(.blocked(nil))
        }
        _ = await sink?(.pairing(isEnrolled ? .paired : .unpaired))
    }

    private func askForSession(
        _ method: RelayRequest.Method,
        _ body: RelayRequest.Body? = nil,
        recheck: Bool
    ) async throws -> RelayAnswer.Session {
        do {
            let (data, _) = try await exchange(RelayRequest("/session" + Self.client, method, body), recheck: recheck)
            return try RelayAnswer.decode(from: data)
        } catch let failure as RelayFailure {
            isOutdated = failure.code == "outdated"
            await retire(after: failure)
            throw failure
        }
    }

    /// Takes the token and the limits of a session.
    ///
    /// - Throws: ``SealError/malformed`` when they are not as they should be.
    func accept(_ answer: RelayAnswer.Session) throws {
        guard let token = answer.token, Self.isToken(token), let expires = answer.expires else { throw SealError.malformed }
        if let policy = answer.policy {
            guard policy.isValid else { throw SealError.malformed }
            if state.policy != policy {
                state.policy = policy
                limits.update(policy)
                try persist()
            }
        }
        self.token = token
        expiry = expires
    }

    /// Whether a text can be a token, which goes in a header and in the name of a protocol.
    private static func isToken(_ text: String) -> Bool {
        let isShortEnough = (1...1024).contains(text.utf8.count)
        return isShortEnough && text.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "-._".contains($0)) }
    }
}

// MARK: - The pairing

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Asks to enter the channel.
    ///
    /// - Throws: Why it could not. A refusal for good ends the pairing.
    private func enrol(with document: Data) async throws {
        do {
            let (body, response) = try await exchange(RelayRequest("/devices", .post, .sealed(document)))
            _ = try RelayAnswer.decode(RelayAnswer.Done.self, from: body)
            if let date = response.value(forHTTPHeaderField: "Date") { state.pairedAt = Self.date(inHeader: date) }
        } catch let failure as RelayFailure {
            // The device may exist from an earlier attempt whose answer was lost. The session says it.
            if ["used", "device_exists"].contains(failure.code) { return }
            if failure.endsEnrolment { await retirePairing() } else { await retire(after: failure) }
            throw failure
        }
    }

    private static func date(inHeader text: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return formatter.date(from: text)
    }

    /// Notes that the computer signed this device in, however it is known.
    func confirmEnrolment() async {
        guard !state.revoked, !isEnrolled else { return }
        isEnrolled = true
        confirmTools()
        _ = await sink?(.pairing(.paired))
    }

    /// Lets the app show its tools as soon as it opens.
    ///
    /// That it cannot be written changes nothing else.
    private func confirmTools() {
        guard !state.revoked, state.confirmedForUI != true else { return }
        state.confirmedForUI = true
        try? persist()
    }

    /// Ends the pairing when a refusal says that Wink Cloud does not know this device.
    func retire(after failure: RelayFailure) async {
        guard failure.status == 403, ["revoked", "unknown_key"].contains(failure.code) else { return }
        await retirePairing()
    }

    /// Ends the pairing, because this device was unpaired.
    func retirePairing() async {
        state.revoked = true
        state.enrolment = nil
        state.blockedUntil = nil
        token = nil
        isEnrolled = false
        closeSocket()
        retryWake?.cancel()
        try? persist()
        _ = await sink?(.pairing(.revoked))
        await announce(isReached: false)
    }
}

extension RelayFailure {
    /// Whether the invitation cannot let this device in, however many times it asks.
    fileprivate var endsEnrolment: Bool {
        guard retryAt == nil else { return false }
        return [400, 403, 404, 409, 410, 422].contains(status) || (status == 429 && code == "too_many_devices")
    }
}
