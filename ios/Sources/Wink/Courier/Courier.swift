import Foundation
import WinkProtocol

/// The overlay's side of the transport: it hands over what the person sends, and writes in the record what comes back.
///
/// Its rules are those of the web SDK:
/// - What is not answered goes again on the next round.
/// - A refusal ends the instruction, which the queue shows failed, unless it says when to try again.
/// - A refused edit ends only the edit: the instruction goes back to how it last went.
/// - A withdrawal is kept until the other side answers it.
/// - Nothing goes while the device is known not to be paired.
///
/// Its state is here, and what it does in one extension for each concern.
@MainActor
final class Courier {
    /// What is kept on the device, which the queue and the conversations are drawn from.
    let record: CourierRecord
    /// Where voice notes wait to be sent.
    var voiceNotes = FileManager.default.temporaryDirectory

    /// What carries.
    ///
    /// Without one, what is sent waits in the outbox.
    var transport: (any WinkTransport)? {
        didSet { transportChanged() }
    }

    init(folder: URL, transport: (any WinkTransport)? = nil) {
        record = CourierRecord(root: folder)
        self.transport = transport
        readLast()
        // A change of identifier that was cut short is finished or undone before anything reads the record.
        finishRenaming()
        sweepFlights()
    }

    // MARK: Who it works for

    /// Whether it is the overlay's, and so its transport says the limits that the overlay shows.
    var presentsOverlay = false
    /// Fills in what an instruction says of the app, the device and the screen.
    var stamp: (inout Instruction) -> Void = { _ in }
    /// Called when something came back and was written.
    var changed: () -> Void = {}
    /// Called when what is on its way changed.
    var activityChanged: () -> Void = {}
    /// Called when another channel takes this one's place, before its record is deleted.
    var recordReplaced: () -> Void = {}

    // MARK: What is known of the computer

    /// Whether this device reaches the other side.
    var link: Link?
    /// Whether the computer is connected, and whether an agent attends the channel.
    var host = HostPresence()
    /// Whether this device is paired.
    var pairing: Pairing?
    /// Whether the agent has said anything since this connection began.
    var heardAgent = false
    /// Whether the system says that there is no network.
    var networkDown = false {
        didSet { if networkDown != oldValue { changed() } }
    }
    /// What was last shown, for when the app opens again.
    var lastLight: LastLight?
    var lastPanel: LastPanel?
    var resting = false
    var needsHost = false
    var blockedUntil: Date?
    var testingConnection = false

    // MARK: The clocks

    /// The time by this device's clock, for limits and expiries.
    var retryNow: () -> Date = { Date() }
    /// How far ahead of this device's clock the other side's is, as it last said.
    ///
    /// Identifiers are made with it until the app ends.
    var clockOffset: TimeInterval = 0

    /// A burst of replies kept during an outage drains one at a time.
    var nextQueuedReply = Date.distantPast

    // MARK: The rounds

    /// The round going on, if any: one at a time.
    var round: Task<Bool, Never>?
    /// Whether something became due while a round went on, which another one must look at.
    var deliveryDue = false
    /// Whether rounds may start by themselves: only while the app is on the screen.
    var automaticDelivery = false
    /// The round that starts when a limit ends, and when that is.
    var wake: Task<Void, Never>?
    var wakeDeadline: Date?
    var localWakeDeadline: Date?

    // MARK: What is on its way

    /// Those sent or changed that no round has looked at yet.
    var requested: Set<String> = []
    /// Those that the transport has in hand, which it has not answered.
    var handing: Set<String> = []
    /// The one with files that is going.
    ///
    /// They go one at a time and by themselves, so a text or a cancellation never waits for a video.
    var upload: Task<Void, Never>?
    /// Those with files that wait for it.
    var queued: Set<String> = []
    /// Those with files that have had their attempt since a refresh was last asked for.
    var uploaded: Set<String> = []
    #if os(iOS)
    /// What is being uploaded, which can be cut when the person withdraws it.
    var relaySubmission: (id: String, task: Task<Outcome, Never>)?
    #endif

    // MARK: What waits

    /// Until when no other file is tried, after the other side said that there is no room: the first in line asks for all of them.
    var noRoomUntil = Date.distantPast
    /// Until when each video waits to know what the computer opens.
    var videoPresenceDeadlines: [String: Date] = [:]
    /// How many times each one has failed by itself since the app started.
    var failedAttempts: [String: Int] = [:]

    // MARK: What is over

    /// Those that the queue no longer lists, which it does not read again, with the instruction of those sent from here.
    ///
    /// A newer receipt takes one out.
    var history: [String: Instruction?] = [:]
    /// The retries among them, by what they repeat.
    var pastRetries: [String: String] = [:]
    /// The new identifier of those given another, by the old one, which a card opened before still has.
    var newIDs: [String: String] = [:]

    // MARK: The connection

    /// Counts the transports.
    ///
    /// Only the last one is connected, and only what it says is written.
    private var generation = 0
    private var connectedGeneration = -1
}

// MARK: - The transport

extension Courier {
    /// The transport to Wink Cloud, when that is the one.
    @available(iOS 26, macOS 26, *)
    var relay: RelayDevice? {
        transport as? RelayDevice
    }

    /// Returns the transport, connected.
    func connectedTransport() async -> (any WinkTransport)? {
        guard let transport else { return nil }
        if connectedGeneration != generation {
            connectedGeneration = generation
            let generation = generation
            let receive: @MainActor @Sendable (Inbound) -> Bool = { [weak self] inbound in
                // One that was replaced says nothing more: it is left out on purpose.
                guard let self, self.generation == generation else { return true }
                return self.take(inbound)
            }
            if #available(macOS 26, iOS 26, *), let relay = transport as? RelayDevice {
                await relay.observe(receive) { [weak self] in
                    guard let self, self.generation == generation else { return true }
                    return self.pairing == .paired && !self.testingConnection && !self.hasDeliveryWork
                }
            } else {
                await transport.connect(receive)
            }
        }
        return transport
    }

    /// Lets go of all that belongs to the transport that was here, so that a new pairing starts with nothing of another computer's.
    private func transportChanged() {
        if #available(iOS 26, macOS 26, *), presentsOverlay { SessionPolicy.select(relay?.limits) }
        nextQueuedReply = .distantPast
        cancelWake()
        videoPresenceDeadlines.removeAll()
        generation += 1
        sweepFlights()
        host = HostPresence()
        link = nil
        pairing = nil
        heardAgent = false
        resting = false
        needsHost = false
        blockedUntil = nil
        readLast()
    }

    /// Lets the transport forget what it kept of those that are over.
    private func sweepFlights() {
        guard let transport else { return }
        // A list that cannot be read says nothing of what is still to be answered.
        let names = try? FileManager.default.contentsOfDirectory(atPath: record.folder(of: .outbox).path)
        guard let names else { return }
        let unanswered = names.filter {
            WinkProtocol.isValidID($0) && !record.contains($0, inAnyOf: .ended, .received, .failed, .done)
        }
        transport.sweepFlights(keeping: Set(unanswered))
    }
}

// MARK: - The computer

extension Courier {
    /// Whether what carries is Wink Cloud, and not a folder.
    var usesRelay: Bool {
        if #available(macOS 26, iOS 26, *), relay != nil { return true }
        return link != nil || pairing != nil || host.connected != nil || host.attendance != nil || host.handles != nil
    }

    /// What the computer can take.
    ///
    /// Over Wink Cloud it is nothing until its first signed presence says it. A folder's presence does not say it, and means all of it.
    var capabilities: RelayHandles {
        if pairing == .revoked { return RelayHandles() }
        if usesRelay { return host.handles ?? RelayHandles() }
        let isKnown = record.presence != nil
        return RelayHandles(captures: isKnown, recordings: isKnown, voice: isKnown)
    }

    /// Whether the computer is there.
    var isConnected: Bool {
        if usesRelay { return !needsHost && link?.reached == true && host.connected == true }
        return record.presence?.isConnected() ?? false
    }

    /// The light, by the facts alone.
    var light: ChannelLight {
        if usesRelay { return ChannelLight(link: link, host: host) }
        switch record.presence?.attention() {
        case .attended: return .green
        case .unattended: return .yellow(reason: nil)
        default: return .red
        }
    }
}
