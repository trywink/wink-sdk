import Foundation
import WinkProtocol

/// Taking back what was sent: out of the queue at once, and from the other side when it answers.
extension Courier {
    /// How much of a task's text its cancellation quotes, in characters.
    private static let quoteLength = 80

    /// Cancels an instruction from the queue: it is withdrawn if the computer does not have it, and a cancellation follows it if it does.
    ///
    /// The record is looked at when the person taps, because a receipt may have come after the row was drawn.
    func cancel(_ instruction: Instruction) {
        let id = instruction.id
        guard WinkProtocol.isValidID(id), !record.contains(id, inAnyOf: .ended, .withdrawn, .done, .failed) else { return }
        let isOnTheComputer = instruction.from != nil || record.contains(id, inAnyOf: .received, .working)
        guard isOnTheComputer else {
            withdraw(id)
            return
        }
        let text = instruction.text
        let quote = text.count > Self.quoteLength ? text.prefix(Self.quoteLength) + "…" : text
        send(text: UserText.accepts(quote) ? quote : "", attachments: [], kind: .cancellation, refersTo: id)
    }

    /// Takes an instruction out of the queue, and back from the other side if it may have it.
    ///
    /// Its document waits in ``CourierRecord/Section/withdrawn`` until the other side answers. If the computer took it meanwhile, a
    /// cancellation goes after it. While the transport reads its files, they stay until the round ends.
    func withdraw(_ id: String) {
        if WinkProtocol.isValidID(id), let newID = newID(noted: id) {
            finishRenaming(id)
            if !record.hasManifest(id), record.hasManifest(newID) {
                withdraw(newID)
                return
            }
        }
        guard WinkProtocol.isValidID(id), !record.contains(id, inAnyOf: .ended, .withdrawn) else { return }
        guard record.wasHanded(id) else {
            record.remove(id, from: .madeOffline)
            endWithdrawal(id)
            return
        }
        guard let document = record.manifestData(of: id), record.write(document, of: id, in: .withdrawn) else { return }
        try? FileManager.default.removeItem(at: record.manifest(of: id))
        // What held back the send does not hold back its withdrawal.
        record.remove(id, from: .madeOffline, .notBefore, .cap)
        #if os(iOS)
        if relaySubmission?.id == id { relaySubmission?.task.cancel() }
        #endif
        Task { await refresh() }
    }

    /// Asks the other side for what the person withdrew.
    func deliverWithdrawals(_ transport: any WinkTransport) async {
        // One that is still going is asked for once it is answered.
        for id in record.ids(in: .withdrawn) where !handing.contains(id) && !isWithdrawalHeldBack(id) {
            transport.release(id)
            switch await transport.withdraw(id) {
            case .accepted, .gone, .newID:
                endWithdrawal(id)
            case .taken:
                cancelTaken(id)
            case .refused(let refusal):
                if let retryAt = refusal.retryAt {
                    record.write(retryAt, of: id, in: .withdrawalNotBefore)
                } else {
                    giveBack(id)
                }
            case .unreachable:
                continue
            }
        }
    }
}

// MARK: - How it ends

extension Courier {
    /// Ends an instruction that the person withdrew, and all that followed it.
    func endWithdrawal(_ id: String) {
        record.add(id, to: .ended)
        if record.isWithdrawn(id), !restoreManifest(of: id) { return }
        if !record.contains(id, in: .sent) { record.removeFiles(of: id) }
        for child in record.ids(in: .outbox) {
            guard let instruction = record.instruction(child), instruction.thread == id || instruction.refersTo == id else { continue }
            record.add(child, to: .ended)
            forgetDelivery(of: child)
        }
        forgetDelivery(of: id)
        changed()
    }

    /// Sends a cancellation after an instruction that the computer took before the withdrawal arrived.
    ///
    /// It is written before the withdrawal is forgotten. Cut short between the two, it goes twice and never none.
    private func cancelTaken(_ id: String) {
        guard send(text: "", attachments: [], kind: .cancellation, refersTo: id) != nil else { return }
        // The computer has it, even if the answer to the send was lost. Noted before its row comes back, so that it never goes twice.
        if !record.contains(id, in: .sent) {
            guard let document = record.data(of: id, in: .withdrawn), record.write(document, of: id, in: .sent) else { return }
        }
        giveBack(id)
    }

    /// Ends a withdrawal that the other side does not take, and not the instruction, whose row is back if the other side has it.
    private func giveBack(_ id: String) {
        guard record.contains(id, in: .sent) else {
            forgetDelivery(of: id)
            return
        }
        guard restoreManifest(of: id) else { return }
        changed()
    }

    /// Puts the document of an instruction that was withdrawn back in the outbox.
    ///
    /// - Returns: False when it could not be written.
    private func restoreManifest(of id: String) -> Bool {
        guard let document = record.data(of: id, in: .withdrawn) else { return true }
        guard record.writeManifest(document, of: id) else { return false }
        record.remove(id, from: .withdrawn, .withdrawalNotBefore)
        return true
    }

    /// Forgets how an instruction went, because nothing more is owed to the other side for it.
    func forgetDelivery(of id: String) {
        transport?.release(id)
        record.remove(id, from: .withdrawn, .withdrawalNotBefore, .handed, .sent, .travelled, .notBefore, .expiry, .cap, .waiting)
        if !handing.contains(id), !record.hasManifest(id) { record.remove(id, from: .outbox) }
    }
}
