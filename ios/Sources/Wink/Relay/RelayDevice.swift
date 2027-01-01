import Foundation
import WinkProtocol
import WinkSealed

/// The transport to Wink Cloud, for a device paired with a computer in a channel.
///
/// Its state is here, and what it does in one extension for each concern.
@available(iOS 26, macOS 26, *)
actor RelayDevice: WinkTransport {
    /// What this device says of itself as a session opens, so that Wink Cloud can ask a version that is too old to update.
    static let client = "?client=ios/0.1.5"

    /// Where the pairing is, with what is on its way.
    let folder: URL
    let identity: Identity
    /// The computer's keys.
    let host: PublicKeys
    let session: URLSession
    var state: RelayState

    // MARK: What can be read at any time

    /// Whose the record of this pairing is.
    nonisolated let owner: ChannelRecord.Owner
    /// The limits in force, for the overlay.
    nonisolated let limits: SessionPolicy
    nonisolated let diagnosticOrigin: String
    nonisolated let diagnosticChannel: String
    nonisolated let diagnosticID: String
    /// Whether the pairing was whole when the app closed.
    nonisolated let restoredTools: Bool
    /// Whether the device was already unpaired when the app closed.
    nonisolated let restoredRevoked: Bool

    // MARK: The session

    /// Who takes what comes.
    var sink: (@MainActor @Sendable (Inbound) -> Bool)?
    /// Whether the state goes to disk.
    ///
    /// Not while this device takes another's place and Wink Cloud has not answered.
    var isSaved = true
    /// Whether the app is on the screen.
    ///
    /// Off it, nothing is asked.
    var isActive = true
    var resting = false
    var deliveryFinished: (@MainActor @Sendable () -> Bool)?
    var blockedUntil: Date { state.blockedUntil ?? .distantPast }
    var accessRevision = 0
    var sendingEnvelope = false
    var nextEnvelope = Date.distantPast
    var nextSnapshot = Date.distantPast
    var snapshotTask: Task<Void, Error>?
    var sendRefusals = 0
    var refreshRefusals = 0
    /// Whether the computer has signed this device in.
    var isEnrolled = false
    /// Whether Wink Cloud no longer takes a version as old as this one.
    var isOutdated = false
    /// What Wink Cloud asks for in each request, and until when it is good.
    var token: String?
    var expiry = Date.distantPast
    /// The session that is being opened, if any.
    var authorizing: Task<Void, Error>?

    // MARK: The connection

    /// Whether Wink Cloud is reached.
    var isOnline = false
    /// What was last said of it.
    var lastLink: Link?
    var socket: URLSessionWebSocketTask?
    var socketSession: URLSession?
    var listener: Task<Void, Never>?
    /// A one-shot deadline while opening the socket or reading the initial backlog.
    var syncDeadline: Task<Void, Never>?
    /// An attachment needs the computer's signed capabilities, either pending sync or already requested.
    enum PresenceRequest { case waiting, sent }
    var presenceRequest: PresenceRequest?
    var writeControl: @Sendable (URLSessionWebSocketTask, String) async throws -> Void = { socket, text in
        try await socket.send(.string(text))
    }
    /// Whether anything came since the socket opened.
    var hasProgressed = false
    /// Whether the socket has just handed over what waited, and the computer may have signed this device in meanwhile.
    var checksEnrolment = false
    /// Whether it is asking without a socket, and when it may again.
    var isPolling = false
    var nextPoll = Date.distantPast
    /// How many times in a row the socket failed, when it may be opened again, and what does it.
    var attempts = 0
    var nextAttempt = Date.distantPast
    var retryWake: Task<Void, Never>?

    // MARK: What goes

    var backoff = SendBackoff()

    init(folder: URL, state: RelayState, identity: Identity, session: URLSession = RelayDevice.makeSession()) throws {
        guard identity.keys.kid.relayHex == state.kid, state.channel.count == ByteCount.identifier,
            RelayOrigin.canonical(state.origin) == state.origin
        else {
            throw SealError.wrongKeys
        }
        self.folder = folder
        self.state = state
        self.identity = identity
        self.session = session
        host = try PublicKeys(signing: state.signing, receiving: state.receiving)
        owner = ChannelRecord.Owner(state)
        limits = SessionPolicy(state.policy)
        diagnosticOrigin = state.origin
        diagnosticChannel = state.channel.relayHex
        diagnosticID = state.kid
        restoredTools = state.canRestoreTools
        restoredRevoked = state.revoked
    }
}
