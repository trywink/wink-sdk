import Foundation
import WinkProtocol
import WinkSealed

/// What comes from Wink Cloud: by the socket, or asked for without one.
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// How often it asks without a socket, in seconds.
    private static let pollInterval: TimeInterval = 30
    /// How many envelopes it asks for at once.
    private static let pageSize = 32
    /// How many bytes the number of an envelope takes on the socket.
    static let numberByteCount = 8

    func connect(_ receive: @escaping @MainActor @Sendable (Inbound) -> Bool) async {
        await observe(receive, restoreTools: false)
        _ = await refresh()
    }

    /// Reading the local pairing attaches the observer before any network work is requested.
    func observe(
        _ receive: @escaping @MainActor @Sendable (Inbound) -> Bool,
        restoreTools: Bool = true,
        deliveryFinished: (@MainActor @Sendable () -> Bool)? = nil
    ) async {
        self.deliveryFinished = deliveryFinished
        sink = receive
        let restored = isEnrolled || (restoreTools && state.canRestoreTools)
        let pairing: Pairing = state.revoked ? .revoked : restored ? .paired : .unpaired
        _ = await receive(.pairing(pairing))
        if !state.revoked, blockedUntil > Date() {
            _ = await receive(.resting)
            _ = await receive(.blocked(blockedUntil))
        }
        _ = await receive(.host(HostPresence(attendance: state.attendance, handles: state.handles)))
        if isOnline { await announce(isReached: true) }
    }

    /// Asks for what waits, page by page, and acknowledges it.
    func poll() async {
        guard !isPolling, socket == nil, isActive, !resting, !state.revoked, blockedUntil <= Date() else { return }
        isPolling = true
        defer {
            isPolling = false
            nextPoll = Date().addingTimeInterval(Self.pollInterval)
        }
        do {
            var hasMore = true
            while isActive, !resting, hasMore { hasMore = try await takePage() }
            if isActive, !resting { await announce(isReached: true) }
        } catch {
            if isActive, !resting { await announce(isReached: false) }
        }
    }

    /// Asks for the next envelopes, and keeps them.
    ///
    /// - Returns: Whether there are more.
    private func takePage() async throws -> Bool {
        let page = try await request("/envelopes?after=\(state.after)&limit=\(Self.pageSize)", as: RelayAnswer.Page.self)
        if let host = page.host { _ = await sink?(.host(HostPresence(connected: host.connected, since: host.since))) }
        guard let deliveries = page.envelopes else { throw SealError.malformed }
        await confirmEnrolment()
        for delivery in deliveries { try await keep(Data(relay64: delivery.envelope), number: delivery.n) }
        guard !deliveries.isEmpty else { return false }
        _ = try await request("/acks", .post, .fields(["upTo": state.after]), as: RelayAnswer.Done.self)
        return page.more == true
    }
}

// MARK: - The socket

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Takes a message of the socket: an envelope, or something about the connection.
    func take(_ message: URLSessionWebSocketTask.Message, from socket: URLSessionWebSocketTask) async throws {
        guard self.socket === socket else { throw URLError(.cancelled) }
        switch message {
        case .data(let data):
            guard data.count > Self.numberByteCount else { throw SealError.malformed }
            let number = data.prefix(Self.numberByteCount).reduce(UInt64.zero) { $0 << 8 | UInt64($1) }
            try await keep(Data(data.dropFirst(Self.numberByteCount)), number: number)
            try await writeControl(socket, #"{"t":"ack","upTo":\#(number)}"#)
            guard self.socket === socket else { return }
            if syncDeadline != nil { watchSync(on: socket) }
            hasProgressed = true
            attempts = 0
            // The final receipt is acknowledged before the socket is allowed to close.
            if isOnline, await deliveryFinished?() == true, self.socket === socket { await idle() }
        case .string(let text):
            try await take(Data(text.utf8))
        @unknown default:
            throw SealError.malformed
        }
    }

    private func take(_ text: Data) async throws {
        let message = try RelayAnswer.decode(RelayAnswer.SocketMessage.self, from: text)
        switch message.t {
        case "refused":
            if let error = message.error, error == "suspended" || error == "inactive" {
                await block(for: error, until: message.retryAt)
            }
        case "host":
            _ = await sink?(.host(HostPresence(connected: message.connected, since: message.since)))
        case "synced":
            syncDeadline?.cancel()
            syncDeadline = nil
            checksEnrolment = true
            await announce(isReached: true)
            try await checkEnrolment()
            if presenceRequest != nil { await requestPresence() }
        case "ping":
            if let socket { try await writeControl(socket, #"{"t":"pong"}"#) }
        case "enrolled":
            await confirmEnrolment()
        default:
            break
        }
    }

    /// Asks once whether the computer has signed this device in, because it may have before this socket opened.
    ///
    /// A page of nothing says it, and moves no mark.
    private func checkEnrolment() async throws {
        guard !isEnrolled, checksEnrolment, nextPoll <= Date() else { return }
        checksEnrolment = false
        nextPoll = Date().addingTimeInterval(Self.pollInterval)
        do {
            _ = try await request("/envelopes?after=\(state.after)&limit=0", as: RelayAnswer.Page.self)
            await confirmEnrolment()
        } catch let failure as RelayFailure where failure.code == "not_enrolled" {}
    }
}
