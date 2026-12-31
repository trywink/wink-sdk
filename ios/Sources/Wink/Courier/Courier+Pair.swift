import Foundation
import WinkProtocol

// MARK: - Pairing

@available(iOS 26, macOS 26, *)
extension Courier {
    /// Goes on with the saved pairing and its own record.
    ///
    /// Neither goes without the other: nothing of another channel goes through it.
    ///
    /// - Parameters:
    ///   - folder: Where the pairing is.
    ///   - keys: Where the device's keys are.
    ///   - session: What makes the requests.
    func restore(from folder: URL, keys: RelayKeys = .keychain, session: URLSession = RelayDevice.makeSession()) {
        guard let device = try? RelayDevice.restore(folder, keys: keys, session: session) else { return }
        try? adopt(device)
    }

    /// Pairs with a channel.
    ///
    /// What belongs to the one that it replaces is deleted once this pairing is made.
    ///
    /// - Parameters:
    ///   - reference: The reference of the invitation.
    ///   - relay: The address of Wink Cloud.
    ///   - name: What the computer will call this device.
    ///   - folder: Where the pairing is kept.
    ///   - keys: Where the device's keys are kept.
    ///   - session: What makes the requests.
    /// - Throws: Why it could not be made. The pairing that there was goes on.
    func pair(
        _ reference: String,
        relay: String,
        name: String,
        link folder: URL,
        keys: RelayKeys = .keychain,
        session: URLSession = RelayDevice.makeSession()
    ) async throws {
        await self.relay?.foreground(false)
        // No round may write in the record while it changes hands.
        transport = nil
        await finishRound()
        do {
            let device = try await RelayDevice.pair(
                reference,
                address: relay,
                name: name,
                folder: folder,
                keys: keys,
                session: session,
                replacing: ChannelRecord.owner(of: record.root)
            )
            try adopt(device)
        } catch {
            restore(from: folder, keys: keys, session: session)
            throw error
        }
        await refresh()
    }

    private func adopt(_ device: RelayDevice) throws {
        try ChannelRecord.settle(record.root, for: device.owner, voiceNotes: voiceNotes) {
            history = [:]
            pastRetries = [:]
            recordReplaced()
        }
        transport = device
        // Known from the first moment, before the first round says it.
        if device.restoredRevoked { take(.pairing(.revoked)) }
    }
}

// MARK: - What would be lost

extension Courier {
    /// Where the overlay keeps the card that is half written.
    nonisolated static let draftFile = ".draft.json"
    nonisolated static let drawingsFile = ".drawings.json"

    /// Whether something here has not reached the computer: a task or an edit that is still to go, or a card that is half written.
    var hasUnsent: Bool {
        for name in [Self.draftFile, Self.drawingsFile]
        where FileManager.default.fileExists(atPath: record.root.appendingPathComponent(name).path) {
            return true
        }
        return record.ids(in: .outbox).contains { id in
            guard !record.contains(id, inAnyOf: .received, .done, .failed, .ended), let document = record.manifestData(of: id) else {
                return false
            }
            return document != record.data(of: id, in: .sent)
        }
    }
}
