import Foundation

// MARK: - Requests

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// The address of the channel.
    var base: String { state.origin + "/v2/channels/" + state.channel.relayHex }

    /// Makes a session that keeps nothing and follows no redirection.
    static func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.sayNothingOfTheApp()
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration, delegate: RelayDelegate(), delegateQueue: nil)
    }

    /// Asks Wink Cloud for something, in a session that opens first if there is none.
    ///
    /// - Throws: A ``RelayFailure`` when it refuses, or what kept it from answering.
    func request<Answer: Decodable>(
        _ path: String,
        _ method: RelayRequest.Method = .get,
        _ body: RelayRequest.Body? = nil,
        as answer: Answer.Type = Answer.self
    ) async throws -> Answer {
        try await authorize()
        return try await authorizedRequest(RelayRequest(path, method, body), as: answer)
    }

    private func authorizedRequest<Answer: Decodable>(_ request: RelayRequest, as answer: Answer.Type) async throws -> Answer {
        do {
            let (data, _) = try await exchange(request, token: token)
            return try RelayAnswer.decode(answer, from: data)
        } catch let failure as RelayFailure {
            if failure.status == 401 { token = nil }
            await retire(after: failure)
            throw failure
        }
    }

    /// Makes a request, and checks that it was not refused.
    func exchange(
        _ request: RelayRequest,
        token: String? = nil,
        recheck: Bool = false
    ) async throws
        -> (body: Data, response: HTTPURLResponse)
    {
        guard let urlRequest = request.urlRequest(base: base, token: token), isActive else { throw URLError(.cancelled) }
        guard blockedUntil <= Date() || (recheck && request.path == "/session" + Self.client) else {
            throw RelayFailure(status: 429, code: "suspended", retryAt: blockedUntil)
        }
        let (body, response) = try await session.data(for: urlRequest)
        do { try RelayFailure.check(response, body) } catch let failure as RelayFailure {
            if failure.isAccountBlock { await block(for: failure.code, until: failure.retryAt) }
            throw failure
        }
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (body, response)
    }
}

// MARK: - What the panels ask

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Returns the names of the account and of this device, after giving this one another if asked to.
    ///
    /// - Throws: What went wrong.
    func aliases(saving edit: DeviceAliases.Edit? = nil) async throws -> DeviceAliases {
        if let edit, edit.device != diagnosticID { throw URLError(.cancelled) }
        let answer: RelayAnswer.Aliases
        if let edit {
            answer = try await request("/aliases", .post, .fields(edit))
        } else {
            answer = try await request("/aliases")
        }
        guard let aliases = DeviceAliases(answer, channel: diagnosticChannel, deviceID: diagnosticID),
            edit == nil || aliases.device.alias == edit?.alias
        else { throw URLError(.badServerResponse) }
        return aliases
    }

    /// One refresh for all panels.
    ///
    /// Older relays return only the weekly figures.
    func snapshot() async throws {
        if let snapshotTask { return try await snapshotTask.value }
        guard nextSnapshot <= Date() else {
            throw RelayFailure(status: 429, code: "rate_limited", retryAt: nextSnapshot)
        }
        let task = Task {
            if blockedUntil > Date() {
                // Only an explicit check may ask if the administrator has restored access.
                nextSnapshot = Date().addingTimeInterval(1)
                try await authorize(recheck: true)
            }
            let answer = try await usageAnswer("/usage?include=state")
            _ = await sink?(.usage(answer.flatMap(WeeklyUsage.init)))
            if let host = answer?.host { _ = await sink?(.host(HostPresence(connected: host.connected, since: host.since))) }
            if let aliases = answer?.aliases.flatMap({ DeviceAliases($0, channel: diagnosticChannel, deviceID: diagnosticID) }) {
                _ = await sink?(.aliases(aliases))
            } else if let names = try? await aliases() {
                _ = await sink?(.aliases(names))
            }
            await readOnDemand()
        }
        snapshotTask = task
        defer { snapshotTask = nil }
        do {
            try await task.value
            refreshRefusals = 0
            nextSnapshot = Date().addingTimeInterval(1)
        } catch let failure as RelayFailure {
            if failure.isAccountBlock {
                nextSnapshot = Date().addingTimeInterval(1)
            } else {
                nextSnapshot = retryDate(for: failure, failures: &refreshRefusals)
            }
            throw failure
        }
    }

    /// A manual check reads from the durable cursor even when a silent socket appears open.
    ///
    /// Resume the socket only for work that still needs it.
    private func readOnDemand() async {
        guard isActive, !state.revoked, blockedUntil <= Date() else { return }
        let wasOpen = socket != nil
        if wasOpen {
            closeSocket()
            await announce(isReached: false, isTrying: true)
        }
        guard socket == nil, isActive else { return }
        resting = false
        await poll()
        let finished = await deliveryFinished?() ?? !wasOpen
        guard socket == nil, !resting else { return }
        if finished {
            await idle()
        } else {
            nextAttempt = .distantPast
            _ = await refresh()
        }
    }

    /// Respect the later of the relay's deadline and a randomized, increasing delay.
    func retryDate(for failure: RelayFailure, failures: inout Int) -> Date {
        if failure.code == "rate_limited" { failures = min(failures + 1, 6) }
        let delay = max(1, SendBackoff.delay(doublings: failures + 1))
        return max(failure.retryAt ?? .distantPast, Date().addingTimeInterval(delay))
    }

    /// Returns how much of the week's quota is spent, or nil on a plan without one.
    ///
    /// - Throws: What went wrong.
    func weeklyUsage() async throws -> WeeklyUsage? {
        try await usageAnswer("/usage").flatMap(WeeklyUsage.init)
    }

    private func usageAnswer(_ path: String) async throws -> RelayAnswer.Usage? {
        // Only a 404 from /usage says that this plan has no allowance.
        try await authorize()
        do {
            return try await authorizedRequest(RelayRequest(path, .get), as: RelayAnswer.Usage.self)
        } catch let failure as RelayFailure where failure.status == 404 && failure.code == "unknown" {
            return nil
        }
    }
}
