import CryptoKit
import Foundation
import WinkSealed

/// The conversation with a computer that turns the six digits into an invitation to its channel.
@available(iOS 26, macOS 26, *)
struct PairingExchange: Sendable {
    enum Failure: Error {
        case invalidCode, expired, refused, unavailable, malformed, outdated, claimed, otherAddress, cancelled, unverified
    }

    let key = P384.KeyAgreement.PrivateKey()
    private let code: PairingCode
    private let origin: String

    init(code: PairingCode, relay: String) throws {
        guard let origin = RelayOrigin.canonical(relay), origin == relay, origin.hasPrefix("https://") else {
            throw Failure.unavailable
        }
        self.origin = origin
        self.code = code
    }

    /// Gets the invitation that the computer gives for the code.
    ///
    /// - Parameters:
    ///   - model: The model of this device, which is its name until it gets another.
    ///   - makeSession: Makes the sessions of the network.
    ///   - wait: How long to wait before Wink Cloud is asked again.
    ///   - life: How long the code lasts.
    ///   - confirm: Shows a number, and returns once the user says that the computer shows the same one. Until then nothing is asked for or
    ///     opened.
    /// - Returns: The invitation, as text.
    /// - Throws: `Failure`, an error of the network, or what `confirm` throws.
    func resolve(
        model: String,
        makeSession: @Sendable () -> URLSession = RelayDevice.makeSession,
        wait: Duration = .seconds(2),
        life: Duration = .seconds(180),
        confirm: @escaping @Sendable (String) async throws -> Void
    ) async throws -> String {
        let session = makeSession()
        let relay = PairingRelay(session: session, origin: origin, wait: wait, deadline: .now + life)
        // The timeout of a request starts again with each byte. This one bounds a slow answer as well.
        let cutoff = Task {
            try await Task.sleep(until: relay.deadline)
            session.invalidateAndCancel()
        }
        defer {
            cutoff.cancel()
            session.invalidateAndCancel()
        }

        let name = Self.plain(model)
        let claim = PairingRelay.Message(
            version: 3,
            code: code.digits,
            name: name,
            publicKey: key.publicKey.x963Representation
        )
        guard let claimed = try await relay.post(.claim, claim), let ticket = claimed.ticket, Self.isValid(ticket: ticket) else {
            throw Failure.malformed
        }
        do {
            let agreement = try await agree(on: claimed.commitment, ticket: ticket, name: name, through: relay)
            try Task.checkCancellation()
            try await Self.confirm(agreement.number, before: relay.deadline, with: confirm)
            try Task.checkCancellation()

            guard let box = try await relay.answer(.result, .init(ticket: ticket)).box else { throw Failure.malformed }
            let reference = try agreement.reference(box, with: key)
            try Task.checkCancellation()
            return reference
        } catch {
            // This one's session is closed, so the news goes in another.
            if Self.mustTell(error) { relay.cancel(ticket, in: makeSession()) }
            throw error
        }
    }
}

// MARK: - Its steps

@available(iOS 26, macOS 26, *)
extension PairingExchange {
    private static func isValid(ticket: String) -> Bool {
        !ticket.isEmpty && ticket.utf8.count <= 2048
    }

    /// Exchanges the keys with the computer.
    ///
    /// The computer promises its key and its nonce before it, or Wink Cloud, can know the nonce of this device.
    private func agree(
        on commitment: Data?,
        ticket: String,
        name: String,
        through relay: PairingRelay
    ) async throws -> PairingAgreement {
        guard let commitment, commitment.count == SHA256.byteCount else { throw Failure.malformed }
        let nonce = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        _ = try await relay.answer(.nonce, .init(ticket: ticket, nonce: nonce))
        let host = try await relay.answer(.peer, .init(ticket: ticket))

        guard let hostKeyData = host.publicKey, let hostNonce = host.nonce,
            let hostKey = PairingAgreement.publicKey(hostKeyData),
            PairingAgreement.commitment(key: hostKeyData, nonce: hostNonce) == commitment
        else { throw Failure.unverified }

        return PairingAgreement(
            origin: origin,
            code: code.digits,
            name: name,
            hostKey: hostKey,
            hostNonce: hostNonce,
            deviceKey: key.publicKey,
            deviceNonce: nonce
        )
    }

    /// Waits for the user to confirm the number, as long as the code lasts.
    private static func confirm(
        _ number: String,
        before deadline: ContinuousClock.Instant,
        with confirm: @escaping @Sendable (String) async throws -> Void
    ) async throws {
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { try await confirm(number) }
            group.addTask {
                try await Task.sleep(until: deadline)
                throw Failure.expired
            }
            defer { group.cancelAll() }
            try await group.next()
        }
    }

    /// Returns whether Wink Cloud and the computer must be told that this device stopped, as they do not know it yet.
    private static func mustTell(_ error: any Error) -> Bool {
        switch error as? Failure {
        case .invalidCode, .refused, .cancelled, .claimed, .outdated, .otherAddress: false
        case .expired, .unavailable, .malformed, .unverified, nil: true
        }
    }
}

// MARK: - The name

@available(iOS 26, macOS 26, *)
extension PairingExchange {
    private static let maximumNameLength = 64

    /// Returns a name with only what Wink Cloud and the computer take in one.
    static func plain(_ name: String) -> String {
        var plain = ""
        for scalar in name.unicodeScalars where isPlain(scalar) {
            let fits = plain.utf16.count + scalar.utf16.count <= maximumNameLength
            if fits { plain.unicodeScalars.append(scalar) }
        }
        plain = plain.trimmingCharacters(in: .whitespacesAndNewlines)
        return plain.isEmpty ? "iPhone" : plain
    }

    private static func isPlain(_ scalar: Unicode.Scalar) -> Bool {
        guard !scalar.properties.isNoncharacterCodePoint else { return false }
        return switch scalar.properties.generalCategory {
        case .control, .format, .lineSeparator, .paragraphSeparator, .surrogate, .unassigned, .privateUse: false
        default: true
        }
    }
}
