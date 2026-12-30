import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// Waits for what must happen, however loaded the machine is.
///
/// Only what never happens takes the whole time.
@MainActor func eventually(_ what: () async -> Bool) async throws {
    for _ in 0..<6000 {
        if await what() { return }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("did not happen")
}

/// A transport for the tests only: it keeps what it is asked, answers what the test says, and says to the overlay what
/// the test gives it, on the next round or at once, as a socket would.
actor TestTransport: WinkTransport {
    private let journals: (any WinkTransport)?
    init(journals: (any WinkTransport)? = nil) { self.journals = journals }
    nonisolated func release(_ id: String) { journals?.release(id) }
    nonisolated func sweepFlights(keeping ids: Set<String>) { journals?.sweepFlights(keeping: ids) }

    struct Sent: Equatable {
        let instruction: Instruction
        /// Each file's name and bytes, as they went.
        let files: [String: Data]
    }

    private(set) var sent: [Sent] = []
    /// The replacements, each with only its new files.
    private(set) var edits: [Sent] = []
    private(set) var withdrawals: [String] = []
    private(set) var connections = 0
    private(set) var rounds = 0
    /// What every send, edit and withdrawal gets.
    private var answer: Outcome = .accepted()
    private var reachable = true
    /// Keep a send in flight until the test finishes the returned stream.
    private var pause: AsyncStream<Void>?
    func pauseNextSend() -> AsyncStream<Void>.Continuation {
        let (stream, control) = AsyncStream<Void>.makeStream()
        pause = stream
        return control
    }
    /// The ids whose send has begun.
    private(set) var started: [String] = []
    /// Gives back what it accepts with where each file went, as a sealed transport does: a `file` object for
    /// each attachment that has none yet.
    private var adds = false
    private var uploads = 0
    /// Said on the next round, and again on each until it is kept.
    private var waiting: [Inbound] = []
    private var receive: (@MainActor @Sendable (Inbound) -> Bool)?

    func answer(_ outcome: Outcome) { answer = outcome }
    /// What the next sends, edits and withdrawals get, one each, before `answer` again.
    func answerNext(_ outcomes: [Outcome]) { next = outcomes }
    private var next: [Outcome] = []
    private func answering() -> Outcome { next.isEmpty ? answer : next.removeFirst() }
    func reachable(_ reached: Bool) { reachable = reached }
    func addsToWhatGoes() { adds = true }
    func sayNextRound(_ inbound: Inbound) { waiting.append(inbound) }
    var unsaid: Int { waiting.count }

    /// Says it now, as a socket does when the other side says something.
    ///
    /// Whether it was kept.
    @discardableResult
    func push(_ inbound: Inbound) async -> Bool { await receive?(inbound) ?? false }

    func connect(_ receive: @escaping @MainActor @Sendable (Inbound) -> Bool) async {
        connections += 1
        self.receive = receive
    }

    func refresh() async -> Bool {
        rounds += 1
        guard reachable else { return false }
        let now = waiting
        waiting = []
        for inbound in now where await receive?(inbound) != true { waiting.append(inbound) }
        return true
    }

    private func read(_ files: [URL]) -> [String: Data] {
        Dictionary(files.map { ($0.lastPathComponent, (try? Data(contentsOf: $0)) ?? Data()) }) { first, _ in first }
    }

    /// Accepts with a time it lets each one go, this long from when it was first sent; an edit keeps it.
    func expiresAfter(_ seconds: TimeInterval) { expiresAfter = seconds }
    private var expiresAfter: TimeInterval?
    private var expiries: [String: Date] = [:]

    private func travelled(_ instruction: Instruction) -> Outcome {
        let answer = answering()
        guard case .accepted = answer else { return answer }
        var expires: Date?
        if let expiresAfter {
            expires = expiries[instruction.id] ?? Date().addingTimeInterval(expiresAfter)
            expiries[instruction.id] = expires
        }
        guard adds else { return .accepted(expires: expires) }
        var went = instruction
        went.attachments = instruction.attachments?.map { attachment in
            var sealed = attachment
            if sealed.file == nil {
                uploads += 1
                sealed.file = .init(
                    id: String(format: "%032x", uploads),
                    key: String(repeating: "ab", count: 32),
                    sha256: String(repeating: "cd", count: 32),
                    size: (attachment.size ?? 0) + 16
                )
            }
            return sealed
        }
        return .accepted(as: went, expires: expires)
    }

    /// Judges each send's id as the relay does, with its clock this far ahead of the device's: an id
    /// more than 10 minutes ahead of it or more than 7 days and 10 minutes behind is `bad_time`, which this transport
    /// answers as the relay's does: `gone` when the relay's time agrees with the device's within 10 minutes (the id is too
    /// old), else `newID` with the difference (the clock is off).
    func judgesTime(relayAhead: TimeInterval) {
        judging = true
        ahead = relayAhead
    }
    private var judging = false
    private var ahead: TimeInterval = 0

    /// Ids sent with no answer yet (`unreachable`), as the relay transport's store of what it sealed knows them.
    private var unanswered: Set<String> = []

    private func badTime(_ id: String) -> Outcome? {
        guard judging, let made = WinkProtocol.time(of: id) else { return nil }
        let now = Date().addingTimeInterval(ahead)
        guard made > now.addingTimeInterval(600) || made < now.addingTimeInterval(-Courier.maximumIDAge) else { return nil }
        // Bytes already sent once with no answer: the other side may hold them, whatever the clocks say.
        if unanswered.contains(id) { return .gone }
        return abs(ahead) <= 600 ? .gone : .newID(clockOffset: ahead)
    }

    func send(_ instruction: Instruction, files: [URL]) async -> Outcome {
        started.append(instruction.id)
        if let pause {
            self.pause = nil
            for await _ in pause { break }
        }
        if let refused = badTime(instruction.id) {
            sent.append(Sent(instruction: instruction, files: read(files)))
            unanswered.remove(instruction.id)
            return refused
        }
        // Read at the end, as an upload reads its files to the last byte.
        sent.append(Sent(instruction: instruction, files: read(files)))
        let outcome = travelled(instruction)
        if outcome == .unreachable { unanswered.insert(instruction.id) } else { unanswered.remove(instruction.id) }
        return outcome
    }

    func edit(_ instruction: Instruction, files: [URL]) async -> Outcome {
        edits.append(Sent(instruction: instruction, files: read(files)))
        return travelled(instruction)
    }

    func withdraw(_ id: String) async -> Outcome {
        withdrawals.append(id)
        return answering()
    }
}

extension URLSession {
    /// Cancels every request, for the end of a test.
    ///
    /// Not `invalidateAndCancel()`: a request still on its way to an invalidated session is an
    /// exception that ends the process, and the suite goes on in another one that only counts the tests left.
    func cancelAll() {
        getAllTasks { tasks in
            for task in tasks { task.cancel() }
        }
    }
}
