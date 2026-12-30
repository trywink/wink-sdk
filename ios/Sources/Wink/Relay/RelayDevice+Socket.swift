import Foundation
import WinkSealed

/// The connection that brings what comes as it comes (docs/SEALED-FORMAT.md#the-socket), and how it is opened again.
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// How long before the socket is opened again while nothing says that it failed, in seconds.
    private static let attemptInterval: TimeInterval = 30
    /// How long before a version that is too old asks again, in case the oldest that works is lowered, in seconds.
    private static let outdatedInterval: TimeInterval = 3600
    /// The largest message, in bytes: an envelope, and before it its number.
    private static let maximumMessageSize = Envelope.maxByteCount + numberByteCount
    /// From how many attempts on the wait no longer grows.
    private static let maximumAttemptCount = 7

    /// Why Wink Cloud closes a socket.
    private enum CloseCode {
        /// The device was unpaired.
        static let unpaired = 4403
        /// It went silent, or a message could not be handed over.
        static let silent = 4408
    }
}

// MARK: - Opening

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Says whether the app is on the screen.
    ///
    /// Off it, there is no connection.
    func foreground(_ isOnScreen: Bool, resume: Bool = true) async {
        isActive = isOnScreen
        guard isOnScreen else {
            closeSocket()
            retryWake?.cancel()
            // Back on the screen, it tries again before it says that Wink Cloud is not reached.
            if !resting { await announce(isReached: false, isTrying: true) }
            return
        }
        nextAttempt = .distantPast
        if resume, !resting { _ = await refresh() }
    }

    /// Keep the session for the next action.
    ///
    /// An idle socket must never schedule its own return.
    func idle() async {
        guard !resting else { return }
        resting = true
        isOnline = false
        lastLink = nil
        nextAttempt = .distantPast
        closeSocket()
        retryWake?.cancel()
        _ = await sink?(.resting)
    }

    func block(for code: String, until: Date?) async {
        accessRevision += 1
        if code == "suspended" { nextSnapshot = max(nextSnapshot, Date().addingTimeInterval(1)) }
        state.blockedUntil = code == "inactive" ? .distantFuture : until ?? Date().addingTimeInterval(60)
        token = nil
        try? persist()
        await idle()
        _ = await sink?(.blocked(blockedUntil))
    }

    /// Opens the socket if there is none, and tries again what came too early for this device's clock.
    func refresh() async -> Bool {
        guard isActive, !state.revoked, blockedUntil <= Date() else { return false }
        resting = false
        if !state.future.isEmpty { try? await openHeld() }
        guard socket == nil, !isPolling, nextAttempt <= Date() else { return isOnline }
        nextAttempt = Date().addingTimeInterval(Self.attemptInterval)
        do {
            try await authorize()
            guard isActive, !resting, let token, socket == nil else { return isOnline }
            try openSocket(token: token)
        } catch {
            if isActive, !isOnline, !resting { await announce(isReached: false) }
            await tryAgain()
        }
        return isOnline
    }

    private func openSocket(token: String) throws {
        guard let url = URL(string: "ws" + base.dropFirst("http".count) + "/socket") else { throw SealError.wrongOrigin }
        let delegate = RelayDelegate { [weak self] socket in
            Task { await self?.greet(on: socket) }
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.sayNothingOfTheApp()
        let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        let socket = session.webSocketTask(with: url, protocols: [RelayDelegate.webSocketProtocol, "wink.token." + token])
        socket.maximumMessageSize = Self.maximumMessageSize
        socketSession = session
        self.socket = socket
        hasProgressed = false
        watchSync(on: socket)
        socket.resume()
        listener = Task { [weak self] in
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    guard let self else { return }
                    try await self.take(message, from: socket)
                }
            } catch {
                await self?.socketFailed(socket)
            }
        }
    }

    /// Extend the deadline when the next envelope has been kept and acknowledged.
    func watchSync(on socket: URLSessionWebSocketTask, timeout: Duration = .seconds(15)) {
        guard socket === self.socket else { return }
        syncDeadline?.cancel()
        syncDeadline = Task { [weak self] in
            do { try await Task.sleep(for: timeout) } catch { return }
            await self?.syncExpired(on: socket)
        }
    }

    private func syncExpired(on socket: URLSessionWebSocketTask) async {
        guard !Task.isCancelled, syncDeadline != nil else { return }
        await socketFailed(socket)
    }

    /// Only a pending attachment may ask a parked computer for its signed capabilities.
    func requestPresence() async {
        guard isActive, !resting, !state.revoked, blockedUntil <= Date(), isEnrolled else { return }
        guard !state.hasRecentPresence else {
            presenceRequest = nil
            return
        }
        guard presenceRequest != .sent else { return }
        presenceRequest = .waiting
        guard let socket, syncDeadline == nil, isOnline else { return }
        presenceRequest = .sent
        do {
            try await writeControl(socket, #"{"t":"presence"}"#)
        } catch {
            await socketFailed(socket)
        }
    }

    /// Resume at the last durable delivery.
    ///
    /// Only the relay initiates a liveness check.
    private func greet(on socket: URLSessionWebSocketTask) async {
        guard socket === self.socket else { return }
        watchSync(on: socket)
        do {
            try await writeControl(socket, #"{"t":"hello","after":\#(state.after)}"#)
        } catch {
            await socketFailed(socket)
        }
    }
}

// MARK: - Closing

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    func closeSocket() {
        if resting || state.revoked {
            presenceRequest = nil
        } else if presenceRequest != nil {
            presenceRequest = .waiting
        }
        syncDeadline?.cancel()
        syncDeadline = nil
        let closed = socket
        socket = nil
        closed?.cancel(with: .goingAway, reason: nil)
        socketSession?.invalidateAndCancel()
        socketSession = nil
        listener?.cancel()
        listener = nil
    }

    /// Closes a socket that failed or was closed, and does what its close code asks for.
    private func socketFailed(_ socket: URLSessionWebSocketTask) async {
        guard socket === self.socket else { return }
        let status = (socket.response as? HTTPURLResponse)?.statusCode
        let closeCode = socket.closeCode.rawValue
        let reason = socket.closeReason
        closeSocket()
        await socketEnded(code: closeCode, reason: reason, status: status)
    }

    func socketEnded(code closeCode: Int, reason: Data?, status: Int?) async {
        if closeCode == 1008, let reason, let text = String(data: reason, encoding: .utf8) {
            if text == "no access" { return await block(for: "inactive", until: nil) }
            let prefix = "suspended "
            let digits = text.dropFirst(prefix.count)
            if text.hasPrefix(prefix), digits.utf8.count == 13, digits.utf8.allSatisfy({ (48...57).contains($0) }),
                let ms = Int64(digits)
            {
                let until = Date(timeIntervalSince1970: Double(ms) / 1000)
                if until > Date() { return await block(for: "suspended", until: until) }
            }
        }
        if closeCode == CloseCode.unpaired {
            await retirePairing()
            return
        }
        if status == 401 { token = nil }
        await announceLoss(wasCut: isOnline)
        guard isActive, !resting, !state.revoked else { return }
        if closeCode == CloseCode.silent, hasProgressed {
            nextAttempt = .distantPast
            retryWake = Task {
                guard !Task.isCancelled, !resting else { return }
                _ = await self.refresh()
            }
            return
        }
        await tryAgain()
    }

    /// Asks without a socket meanwhile, and opens it again after a wait, longer each time.
    private func tryAgain() async {
        guard isActive, !resting, !state.revoked else { return }
        attempts = min(attempts + 1, Self.maximumAttemptCount)
        let delay = isOutdated ? Self.outdatedInterval : SendBackoff.delay(doublings: attempts)
        nextAttempt = Date().addingTimeInterval(delay)
        retryWake?.cancel()
        retryWake = Task {
            guard !Task.isCancelled, !resting else { return }
            if token != nil, nextPoll <= Date() { await poll() }
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            _ = await refresh()
        }
    }
}
