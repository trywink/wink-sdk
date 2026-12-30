import Foundation
import WinkProtocol
import WinkSealed

/// How an envelope is opened, handed over and noted (docs/SEALED-FORMAT.md#opening).
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// How long after an envelope came it can still be opened, in seconds: eight days, and ten minutes for clocks that differ.
    static let envelopeLifetime: TimeInterval = 8 * 24 * 3600 + 10 * 60
    /// How many envelopes from the future are held at once.
    ///
    /// The oldest goes when another one comes.
    private static let maximumHeldCount = 64

    /// Opens an envelope, hands over what it says and notes that it came.
    ///
    /// One that cannot be opened is dropped, because it never could be. One from the future is held.
    ///
    /// - Parameters:
    ///   - bytes: The envelope.
    ///   - number: Its place among those of this device.
    ///   - arrival: When it came.
    ///   - isHeld: Whether it was held until now.
    /// - Throws: What kept it from being written, and then Wink Cloud brings it again. ``SealError/future`` if one that was held still is.
    func keep(_ bytes: Data, number: UInt64, arrival: Date = .now, isHeld: Bool = false) async throws {
        let now = Date()
        do {
            let opened = try identity.open(
                bytes,
                channel: state.channel,
                trust: .device(host: host),
                now: now,
                seen: Set(state.seen.keys),
                latestForgotten: state.forgotten,
                presenceAt: state.presence
            )
            try await handOver(opened, arrival: arrival)
            state.seen[opened.envelope.id] = WinkProtocol.time(of: opened.envelope.id)
        } catch SealError.future {
            if isHeld { throw SealError.future }
            hold(bytes, arrival: now)
        } catch let error where error is SealError || error is DecodingError {
            // Dropped: it could never be opened.
        }
        forgetOld(before: now.addingTimeInterval(-Self.envelopeLifetime))

        let previous = state.after
        state.after = max(previous, number)
        do {
            try persist()
        } catch {
            state.after = previous
            throw error
        }
    }

    /// Opens those held until now, if this device's clock allows it already.
    func openHeld() async throws {
        for held in state.future {
            if held.arrival.timeIntervalSinceNow > -Self.envelopeLifetime {
                do {
                    try await keep(held.bytes, number: state.after, arrival: held.arrival, isHeld: true)
                } catch SealError.future {
                    continue
                }
            }
            state.future.removeAll { $0.bytes == held.bytes }
            try persist()
        }
    }

    private func hold(_ bytes: Data, arrival: Date) {
        guard !state.future.contains(where: { $0.bytes == bytes }) else { return }
        state.future.append(RelayState.Held(bytes: bytes, arrival: arrival))
        if state.future.count > Self.maximumHeldCount { state.future.removeFirst() }
    }

    /// Forgets the identifiers that are too old to come again, and notes the time of the latest one.
    private func forgetOld(before limit: Date) {
        for (id, time) in state.seen where time < limit {
            state.forgotten = max(state.forgotten ?? .distantPast, time)
            state.seen.removeValue(forKey: id)
        }
    }
}

// MARK: - Handing over

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// What the computer says in a presence.
    private struct PresenceDocument: Decodable {
        let at: Date
        let attended: Bool
        let handles: RelayHandles
        let agent: String?
        let reason: String?
    }

    /// Several entries of the conversations in one envelope.
    ///
    /// One that this version does not know is left out.
    struct Bundle: Decodable {
        let entries: [ThreadEntry]

        private enum CodingKeys: String, CodingKey { case entries }

        private struct Element: Decodable {
            let entry: ThreadEntry?

            init(from decoder: Decoder) { entry = try? ThreadEntry(from: decoder) }
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            entries = try container.decode([Element].self, forKey: .entries).compactMap(\.entry)
        }
    }

    /// Hands over what an envelope says.
    ///
    /// - Throws: What kept it from being read or written.
    private func handOver(_ opened: OpenedEnvelope, arrival: Date) async throws {
        guard let sink else { throw URLError(.cancelled) }
        let document = opened.document
        let isKept: Bool
        switch opened.envelope.kind {
        case .instruction:
            throw SealError.wrongKind
        case .receipt:
            let receipt = try WinkProtocol.decoder().decode(Receipt.self, from: document)
            isKept = await sink(.receipts([receipt]))
        case .entry:
            isKept = await sink(.entries(try entries(in: document)))
        case .presence:
            isKept = try await handOverPresence(document, at: opened.presenceAt, arrival: arrival, to: sink)
        }
        if !isKept { throw CocoaError(.fileWriteUnknown) }
    }

    private func entries(in document: Data) throws -> [ThreadEntry] {
        let decoder = WinkProtocol.decoder()
        if let bundle = try? decoder.decode(Bundle.self, from: document) { return bundle.entries }
        return [try decoder.decode(ThreadEntry.self, from: document)]
    }

    private func handOverPresence(
        _ document: Data,
        at date: Date?,
        arrival: Date,
        to sink: @MainActor @Sendable (Inbound) -> Bool
    ) async throws -> Bool {
        let said = try WinkProtocol.decoder().decode(PresenceDocument.self, from: document)
        guard await sink(.presence(Presence(agent: said.agent, lastSeen: said.at, waiting: said.attended))) else { return false }
        let attendance = HostPresence.Attendance(
            at: said.at,
            agent: said.agent,
            attended: said.attended,
            reason: said.reason,
            heard: arrival
        )
        _ = await sink(.host(HostPresence(attendance: attendance, handles: said.handles)))
        state.presence = date
        state.handles = said.handles
        state.attendance = attendance
        if state.hasRecentPresence { presenceRequest = nil }
        return true
    }
}
