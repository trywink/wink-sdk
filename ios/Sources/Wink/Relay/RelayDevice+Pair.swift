import Foundation
import WinkProtocol
import WinkSealed

// MARK: - The saved pairing

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Goes on with the pairing that a folder has, and deletes the keys that are left of earlier ones.
    ///
    /// - Throws: What kept it from being read.
    static func restore(_ folder: URL, keys: RelayKeys = .keychain, session: URLSession = makeSession()) throws -> RelayDevice {
        let state = try savedState(in: folder)
        let identity = try Identity(seeds: keys.read(state.kid))
        let device = try RelayDevice(folder: folder, state: state, identity: identity, session: session)
        for kid in state.retired ?? [] where kid != state.kid { _ = keys.remove(kid) }
        return device
    }

    /// Writes the state, unless another pairing has taken the place of this one.
    func persist() throws {
        guard isSaved else { return }
        let isTheFirst = !FileManager.default.fileExists(atPath: folder.appendingPathComponent(RelayState.file).path)
        guard try isTheFirst || Self.savedState(in: folder).kid == state.kid else { throw SealError.wrongKeys }
        try writeState()
    }

    private func writeState() throws {
        try JSONEncoder().encode(state).write(to: folder.appendingPathComponent(RelayState.file), options: .winkAtomic)
    }

    private static func savedState(in folder: URL) throws -> RelayState {
        try JSONDecoder().decode(RelayState.self, from: Data(contentsOf: folder.appendingPathComponent(RelayState.file)))
    }
}

// MARK: - Pairing

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Pairs this device with the channel of an invitation (docs/SEALED-FORMAT.md#pairing).
    ///
    /// A device that is paired must be unpaired before it changes to another channel or computer, unless its pairing is no longer good.
    ///
    /// - Parameters:
    ///   - text: The reference of the invitation.
    ///   - address: The address of Wink Cloud.
    ///   - name: What the computer will call this device.
    ///   - folder: Where the pairing is kept.
    ///   - keys: Where the private keys are kept.
    ///   - session: What makes the requests.
    ///   - owner: Whose record the app has. When it is another's, nothing here changes until Wink Cloud has taken this device. Its key goes
    ///     in any case, even if the folder no longer says which it was.
    /// - Returns: The device, which waits for the computer to sign it in.
    /// - Throws: Why it could not be made.
    static func pair(
        _ text: String,
        address: String,
        name: String,
        folder: URL,
        keys: RelayKeys = .keychain,
        session: URLSession = makeSession(),
        replacing owner: ChannelRecord.Owner? = nil
    ) async throws -> RelayDevice {
        let reference = try Reference(text)
        let (invitation, origin) = try await invitation(reference, at: address, session: session)
        let previous = try? savedState(in: folder)
        if let previous, !previous.givesWay(to: invitation, at: origin, keys: keys) { throw PairingRefusal.stillPaired }

        let identity = try Identity()
        var retired: [String] = []
        if let owner { retired.append(owner.kid) }
        if let previous { retired += (previous.retired ?? []) + [previous.kid] }
        let state = RelayState(
            origin: origin,
            channel: reference.channel,
            kid: identity.keys.kid.relayHex,
            signing: invitation.host.signing,
            receiving: invitation.host.receiving,
            retired: retired,
            enrolment: try identity.enrol(invitation, name: name)
        )
        let device = try RelayDevice(folder: folder, state: state, identity: identity, session: session)
        if let owner, owner.scope != device.owner.scope { try await device.authorizeUnsaved() }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try await device.install(keys)
        } catch {
            throw PairingRefusal.cannotSave
        }
        try await device.authorize()
        return device
    }

    /// Asks Wink Cloud for an invitation, and checks it against its reference.
    private static func invitation(
        _ reference: Reference,
        at address: String,
        session: URLSession
    ) async throws -> (invitation: Invitation, origin: String) {
        let path = "/v2/channels/" + reference.channel.relayHex + "/invitations/" + reference.id.relayHex
        guard let origin = RelayOrigin.canonical(address), let url = URL(string: origin + path) else { throw SealError.wrongOrigin }
        let (body, response) = try await session.data(from: url)
        try RelayFailure.check(response, body)
        let now = UInt64(Date().timeIntervalSince1970 * 1000)
        return (try Invitation(body, reference: reference, now: now), origin)
    }

    private func authorizeUnsaved() async throws {
        isSaved = false
        try await authorize()
    }

    /// Keeps this device in place of the one that there was, and deletes the keys that it had.
    ///
    /// - Throws: What kept it from being written, and then the other one is as it was.
    func install(_ keys: RelayKeys) throws {
        isSaved = true
        try keys.save(state.kid, identity.seeds)
        do {
            try writeState()
        } catch {
            _ = keys.remove(state.kid)
            throw error
        }
        // The list is already written, so what is cut short here goes on at the next launch.
        state.retired = state.retired?.filter { $0 != state.kid && !keys.remove($0) }
    }
}

@available(iOS 26, macOS 26, *)
extension RelayState {
    /// Whether this pairing may be replaced without being undone first.
    ///
    /// It may by the same computer in the same channel, and when it is no longer good: the device was unpaired, its keys are gone, or it is
    /// with another Wink Cloud.
    fileprivate func givesWay(to invitation: Invitation, at origin: String, keys: RelayKeys) -> Bool {
        let isTheSame =
            channel == invitation.reference.channel && signing == invitation.host.signing && receiving == invitation.host.receiving
        if isTheSame || revoked || self.origin != origin { return true }
        let seeds = try? keys.read(kid)
        return seeds == nil
    }
}
