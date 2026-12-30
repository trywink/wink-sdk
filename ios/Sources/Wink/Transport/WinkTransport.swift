import Foundation
import WinkProtocol

/// What carries between the overlay and the computer.
///
/// It only carries: the ``Courier`` keeps the record of what was sent, and hands over what the transport needs of it. Its shape is that of
/// what Wink Cloud takes (docs/SEALED-FORMAT.md#sending), and the web SDK has the same one, with the same outcomes
/// (`web/packages/web/src/transport.js`). The two differ in this:
/// - Refused at once, a send or an edit leaves the web's card open with what was written. Here the outbox is written first, so the refusal
///   comes with the round: a failed row for a send, and the row back to how it last went for an edit.
/// - An identifier that the other side does not take changes on the spot on the web, up to three times. Here the new one goes on the next
///   round.
/// - An edit here is built on the instruction as it last went, and brings only the new files. The web sends all of them again, and a new
///   capture or recording drops the voice note.
/// - One transport serves the app here. The web has one for each channel, and only the channel on the screen sends.
protocol WinkTransport: Sendable {
    /// Starts handing over what the other side says, as it comes. Called once, before anything else.
    ///
    /// - Parameter receive: Returns whether what it was handed is kept, or left out on purpose. Only then is it acknowledged to the other
    ///   side. The rest is said again later.
    func connect(_ receive: @escaping @MainActor @Sendable (Inbound) -> Bool) async

    /// Brings what is new, which is handed over before this returns.
    ///
    /// - Returns: Whether the other side was reached.
    func refresh() async -> Bool

    /// Sends an instruction with a file for each of its attachments, in their order and with their names.
    ///
    /// Until it is answered, an identifier goes with the same instruction and the same sealed bytes however often it is tried, also after a
    /// restart. Sealed again it would be other bytes, which the other side refuses with `id_taken` though it holds the first ones. A change
    /// made meanwhile follows as an ``edit(_:files:)``.
    ///
    /// When the saved bytes cannot be read, they are made again. Only then does `id_taken` mean that the other side holds this same
    /// instruction, so it counts as accepted.
    func send(_ instruction: Instruction, files: [URL]) async -> Outcome

    /// Replaces an instruction that the computer has not taken with the whole of it as it now stands.
    ///
    /// - Parameters:
    ///   - instruction: What replaces it, built on how it last went, so that an attachment that is kept is described as it went. One that
    ///     it no longer names is dropped.
    ///   - files: The files that are new.
    /// - Returns: How it went.
    func edit(_ instruction: Instruction, files: [URL]) async -> Outcome

    /// Takes back an instruction that the computer has not taken.
    ///
    /// The other side says that it holds none with that identifier also when another sender's is waiting there, and this device is another
    /// sender each time it pairs. So one made before the pairing is refused as ``Refusal/Reason/notPaired`` in place of
    /// ``Outcome/gone``: the rule errs towards keeping a row, never towards losing one.
    func withdraw(_ id: String) async -> Outcome

    /// Whether this one failed by itself and is still waiting to be tried again.
    func holds(_ id: String) async -> Bool

    /// Whether Wink Cloud counted this one as a send.
    func wasCounted(_ id: String) async -> Bool

    /// Forgets the bytes that were sealed for an instruction, once it is written down how it went.
    func release(_ id: String)

    /// Forgets the answer that ended an instruction, once it is written down.
    func forgetFinalAnswer(to id: String) async

    /// Forgets what is kept of every instruction but these, which are still to be answered.
    func sweepFlights(keeping ids: Set<String>)

    /// Lets what was already uploaded for an instruction go with it under its new identifier.
    func moved(_ old: String, to instruction: Instruction) async
}

/// For a transport that seals nothing and keeps nothing.
extension WinkTransport {
    func holds(_ id: String) async -> Bool { false }
    func wasCounted(_ id: String) async -> Bool { false }
    func release(_ id: String) {}
    func forgetFinalAnswer(to id: String) async {}
    func sweepFlights(keeping ids: Set<String>) {}
    func moved(_ old: String, to instruction: Instruction) async {}
}
