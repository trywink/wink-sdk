import Foundation
import WinkProtocol

/// What the queue says of an instruction on its way to the computer.
extension Courier {
    /// What is being done with one that the computer does not have.
    enum DeliveryActivity { case sending, awaitingHost }

    /// How many times one must fail by itself before its row says so.
    private static let attemptsBeforeNotice = 3

    /// Asks for a round for one that was just sent or changed.
    func requestDelivery(_ id: String) {
        guard transport != nil, pairing != .unpaired, pairing != .revoked, WinkProtocol.isValidID(id), !handing.contains(id),
            requested.insert(id).inserted
        else { return }
        activityChanged()
        Task { await refresh() }
    }

    /// Returns what is being done with an instruction, or nil when nothing is or the computer has it.
    func activity(_ id: String) -> DeliveryActivity? {
        guard WinkProtocol.isValidID(id), !record.contains(id, inAnyOf: .received, .failed, .done, .withdrawn, .ended) else { return nil }
        if handing.contains(id) || queued.contains(id) { return .sending }
        if let sent = record.data(of: id, in: .sent), sent == record.manifestData(of: id) { return .awaitingHost }
        return requested.contains(id) ? .sending : nil
    }

    /// Returns why an instruction has not reached the computer, when there is something to say of it.
    func notice(_ id: String, now: Date = Date()) -> DeliveryNotice? {
        guard WinkProtocol.isValidID(id), !record.contains(id, inAnyOf: .ended, .received) else { return nil }
        if record.contains(id, in: .expired) { return .expired }
        if record.contains(id, in: .failed) { return nil }
        if record.contains(id, in: .waiting) { return .waiting }
        if failedAttempts[id, default: 0] >= Self.attemptsBeforeNotice { return .retrying }
        guard let date = record.date(of: id, in: .notBefore), date > now.addingTimeInterval(clockOffset),
            let limit = record.data(of: id, in: .cap).flatMap({ SendCap(rawValue: String(decoding: $0, as: UTF8.self)) })
        else { return nil }
        return .limit(limit, retryAt: date)
    }
}
