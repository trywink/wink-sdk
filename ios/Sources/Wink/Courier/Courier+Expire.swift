import Foundation
import WinkProtocol

/// What ends by its age: what nobody took in time, and the files of what is over.
extension Courier {
    /// How long the queue shows what is over, in seconds.
    ///
    /// Its files stay as long.
    nonisolated static let finishedLifetime: TimeInterval = 24 * 3600
    /// How long one in progress may go without news before it counts as discarded, in seconds.
    nonisolated static let maximumSilence: TimeInterval = 24 * 3600
    /// How old an identifier may be for the other side to take it, in seconds: seven days, and ten minutes for clocks that differ.
    nonisolated static let maximumIDAge: TimeInterval = 7 * 24 * 3600 + 10 * 60
}

// MARK: - What nobody took

extension Courier {
    /// Ends what nobody took in time, by the other side's clock.
    ///
    /// What the computer has is the computer's to end.
    func expire() {
        let now = retryNow().addingTimeInterval(clockOffset)
        expireUnanswered(at: now)
        expireSent(at: now)
    }

    /// Ends what was never answered and is too old to be sent.
    ///
    /// The other side may have it, and with another identifier the computer could do it twice.
    private func expireUnanswered(at now: Date) {
        let known = [CourierRecord.Section.received, .done, .failed].reduce(into: Set<String>()) { $0.formUnion(record.ids(in: $1)) }
        for id in record.ids(in: .outbox) where !known.contains(id) && !record.contains(id, in: .ended) && !handing.contains(id) {
            let instruction: Instruction?
            if record.hasManifest(id) {
                instruction = record.instruction(id)
            } else {
                // A rewrite interrupted after handover can leave only the saved retry.
                guard !record.isWithdrawn(id), let saved = record.document(of: id, in: .handed)?.instruction,
                    saved.id == id, saved.retryOf != nil
                else { continue }
                instruction = saved
            }
            if let instruction, let parent = instruction.thread ?? instruction.refersTo,
                WinkProtocol.isValidID(parent), awaitsResend(parent)
            {
                continue
            }
            guard !record.contains(id, in: .sent), let time = WinkProtocol.time(of: id),
                time.addingTimeInterval(Self.maximumIDAge) < now, expireTask(id)
            else { continue }
            forgetDelivery(of: id)
        }
    }

    /// Ends what the other side has already let go.
    private func expireSent(at now: Date) {
        for id in record.ids(in: .expiry) {
            guard let expiry = record.date(of: id, in: .expiry), expiry <= now else { continue }
            // A received handover may still need its accepted bytes to reserve
            // a local correction. Until .sent is durable, .handed holds the original.
            if record.wasReceived(id), record.contains(id, in: .handed),
                record.contains(id, in: .outbox),
                !record.isWithdrawn(id), !record.contains(id, inAnyOf: .ended, .expired, .failed, .done, .renamed)
            {
                record.remove(id, from: .expiry)
                continue
            }
            let isOnTheComputer = record.contains(id, inAnyOf: .received, .done, .failed)
            // A late receipt can undo a local expiry. Save the accepted bytes
            // outside .sent so manual retry still sees a locally failed item.
            if !isOnTheComputer, record.contains(id, in: .outbox), !record.isWithdrawn(id),
                !record.contains(id, inAnyOf: .ended, .renamed), !record.contains(id, in: Self.acceptedEdit),
                record.contains(id, in: .sent)
            {
                guard let sent = record.data(of: id, in: .sent) else { continue }
                if record.manifestData(of: id) != sent,
                    !record.write(sent, of: id, in: Self.acceptedEdit)
                {
                    continue
                }
            }
            guard isOnTheComputer || expireTask(id) else { continue }
            forgetDelivery(of: id)
            if isOnTheComputer { changed() }
        }
    }

    /// Ends an instruction that nobody took in time, and those that follow it.
    ///
    /// - Returns: False when the computer has it, when it is over, or when it could not be written.
    @discardableResult
    func expireTask(_ id: String) -> Bool {
        guard !record.contains(id, inAnyOf: .received, .ended), fail(id, isExpired: true) else { return false }
        for child in record.ids(in: .outbox) where !record.contains(child, inAnyOf: .received, .ended, .failed) {
            guard let instruction = record.instruction(child), instruction.thread == id || instruction.refersTo == id else { continue }
            fail(child, isExpired: true)
        }
        changed()
        return true
    }
}

// MARK: - What is over

extension Courier {
    /// Deletes the files of what the queue no longer shows.
    ///
    /// Its text stays, for the conversations and the retries that name it.
    func clearFinished() {
        let now = retryNow()
        let sections: [CourierRecord.Section] = [.outbox, .done, .failed, .working, .received]
        let ids = sections.reduce(into: Set<String>()) { $0.formUnion(record.ids(in: $1)) }
        for id in ids where history[id] == nil && !handing.contains(id) {
            guard let end = end(of: id), now.timeIntervalSince(end) >= Self.finishedLifetime else { continue }
            record.removeFiles(of: id)
            let instruction = record.instruction(id)
            history[id] = .some(instruction)
            if let original = instruction?.retryOf, !record.contains(id, in: .ended) { pastRetries[original] = id }
        }
    }

    /// Deletes the captures and the recordings that no card has, because the app was killed.
    func clearLeftovers() {
        RecordingFile.clearOrphans(in: record.root)
    }

    /// Drafts, completed tasks and items awaiting a user's decision never open the network.
    var hasDeliveryWork: Bool {
        if upload != nil || !handing.isEmpty || !record.ids(in: .withdrawn).isEmpty { return true }
        for id in record.ids(in: .outbox) {
            guard record.hasManifest(id), end(of: id) == nil, !awaitsResend(id),
                !record.contains(id, inAnyOf: .failed, .done, .ended, .renamed)
            else { continue }
            if let date = record.date(of: id, in: .notBefore) {
                // A quota expires on the relay clock. Other retries are set by the device.
                let deadline = record.contains(id, in: .cap) ? date : date.addingTimeInterval(clockOffset)
                if deadline > retryNow().addingTimeInterval(clockOffset) {
                    scheduleWake(at: deadline)
                    continue
                }
            }
            return true
        }
        return false
    }

    /// Returns when an instruction was over, or nil while something can still come of it.
    private func end(of id: String) -> Date? {
        if record.isWithdrawn(id) || awaitsResend(id) { return nil }
        if let ended = record.modificationDate(of: id, in: .ended) { return ended }
        if let final = latestDate(of: id, in: .done, .failed) { return final }
        guard let lastNews = latestDate(of: id, in: .working, .received) else { return nil }
        let givenUp = lastNews.addingTimeInterval(Self.maximumSilence)
        return givenUp <= retryNow() ? givenUp : nil
    }

    private func latestDate(of id: String, in sections: CourierRecord.Section...) -> Date? {
        sections.compactMap { record.modificationDate(of: id, in: $0) }.max()
    }
}
