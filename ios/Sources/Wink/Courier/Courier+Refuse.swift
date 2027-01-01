import Foundation
import WinkProtocol

/// What a refusal means for an instruction: when it goes again, or why it ended.
extension Courier {
    /// How long one waits before asking again whether there is room, in seconds.
    private static let roomCheckInterval: TimeInterval = 30

    /// Ends an instruction that was refused, unless the other side said when to try again.
    ///
    /// - Parameters:
    ///   - refusal: What the other side answered.
    ///   - id: The instruction.
    ///   - sent: The bytes of the document that was refused, which may have changed since.
    func writeRefusal(_ refusal: Refusal, of id: String, sent: Data) {
        guard let retryAt = refusal.retryAt else {
            end(id, after: refusal, sent: sent)
            return
        }
        if refusal.code == Refusal.Code.waitingForVideoPresence {
            videoPresenceDeadlines[id] = retryAt
            scheduleWake(at: retryAt.addingTimeInterval(clockOffset))
            return
        }
        // The relay gives an absolute time. A non-quota hold on disk uses the device clock, also on the next launch.
        if refusal.code == "rate_limited" {
            let local = retryAt.addingTimeInterval(-clockOffset)
            if let item = record.instruction(id), isQueuedReply(item) {
                nextQueuedReply = max(nextQueuedReply, local)
                scheduleWake(at: nextQueuedReply.addingTimeInterval(clockOffset))
            }
            holdBack(id, until: local)
        } else {
            holdBack(id, until: retryAt)
        }
        if let limit = refusal.limit {
            record.write(Data(limit.rawValue.utf8), of: id, in: .cap)
            scheduleWake(at: retryAt)
        } else {
            record.remove(id, from: .cap)
        }
        changed()
    }

    /// Leaves one waiting for another to end, and asks again in a while.
    func waitForRoom(_ id: String, after refusal: Refusal) {
        record.add(id, to: .waiting)
        let nextCheck = retryNow().addingTimeInterval(Self.roomCheckInterval)
        holdBack(id, until: nextCheck)
        if refusal.cap == .space { noRoomUntil = nextCheck }
        changed()
    }
}

// MARK: - Holding back

extension Courier {
    private func holdBack(_ id: String, until date: Date) {
        record.write(date, of: id, in: .notBefore)
    }

    /// Whether the other side said not to try a send or an edit again before a time still to come.
    func isHeldBack(_ id: String) -> Bool {
        guard let date = record.date(of: id, in: .notBefore) else { return false }
        guard record.contains(id, in: .cap) else { return retryNow() < date }
        // A limit ends by the other side's clock, and a round starts then.
        scheduleWake(at: date)
        return retryNow().addingTimeInterval(clockOffset) < date
    }

    /// Whether the other side said not to try a withdrawal again before a time still to come.
    func isWithdrawalHeldBack(_ id: String) -> Bool {
        guard let date = record.date(of: id, in: .withdrawalNotBefore) else { return false }
        return retryNow() < date
    }
}

// MARK: - Failing

extension Courier {
    /// Ends an instruction here, failed.
    ///
    /// - Returns: False when it could not be written, and so it is as it was.
    @discardableResult
    func fail(_ id: String, reason: String = "", isExpired: Bool = false) -> Bool {
        // A late receipt needs this marker to distinguish local expiry from remote failure.
        let needsMarker = isExpired && !record.contains(id, in: .expired)
        if needsMarker, !record.add(id, to: .expired) { return false }
        guard record.write(note: reason, of: id, in: .failed, at: Date()) else {
            if needsMarker { record.remove(id, from: .expired) }
            return false
        }
        settle(id)
        return true
    }

    /// Ends an instruction that was refused for good.
    private func end(_ id: String, after refusal: Refusal, sent: Data) {
        record.remove(id, from: .notBefore)
        let isTextTooLong = refusal.reason == .cannotSeal && refusal.code == Refusal.Code.textTooLong
        let hasBadFile = refusal.code.flatMap(Refusal.MediaError.init(rawValue:)) != nil
        // One that may have arrived never ends for what it carries.
        if isTextTooLong || hasBadFile, record.contains(id, inAnyOf: .received, .sent) { return }

        // What it carries is refused only while it is still what went: a change made meanwhile can still go.
        let refused = CourierRecord.Document(sent)?.instruction
        let current = record.instruction(id)
        var isOverByteLimit = false
        if isTextTooLong, let refused, refused == current, !UserText.accepts(refused.text) {
            isOverByteLimit = refused.text.utf8.count > UserText.byteLimit
            record.add(id, to: .rejectedText)
        }
        if hasBadFile, let refused, let attachments = refused.attachments, !attachments.isEmpty, attachments == current?.attachments {
            rejectFiles(of: refused, reason: words(for: refusal))
        }
        if refusal.reason == .idTooOld {
            let clockOffset = refusal.resendOffset.flatMap { try? JSONEncoder().encode($0) }
            guard record.write(clockOffset ?? Data(), of: id, in: .tooOld) else { return }
        }
        fail(id, reason: words(for: refusal, isOverByteLimit: isOverByteLimit))
    }

    /// Refuses the files of an instruction, and those of what it repeats while they are the same.
    ///
    /// Discarding a retry shows again what it repeated, which must then say the same.
    private func rejectFiles(of instruction: Instruction, reason: String) {
        record.add(instruction.id, to: .rejectedMedia)
        var retry = instruction
        var seen: Set<String> = [instruction.id]
        while let original = failedOriginal(of: retry), seen.insert(original.id).inserted, haveSameFiles(original, retry) {
            record.add(original.id, to: .rejectedMedia)
            fail(original.id, reason: reason)
            retry = original
        }
    }

    /// Returns what an instruction repeats, when it failed without ever leaving this device.
    private func failedOriginal(of retry: Instruction) -> Instruction? {
        guard let id = retry.retryOf, WinkProtocol.isValidID(id), record.contains(id, in: .failed),
            !record.contains(id, inAnyOf: .handed, .sent, .received, .withdrawn, .ended, .done, .expired),
            let original = record.instruction(id), original.id == id, original.from == nil
        else { return nil }
        return original
    }

    /// Whether two instructions have the same attachments, and all their files are here with the same bytes.
    private func haveSameFiles(_ one: Instruction, _ other: Instruction) -> Bool {
        guard let attachments = one.attachments, attachments == other.attachments,
            attachments.allSatisfy({ WinkProtocol.isValidFileName($0.name) })
        else { return false }
        let files = record.files(of: one)
        let otherFiles = record.files(of: other)
        guard files.count == attachments.count, otherFiles.count == attachments.count else { return false }
        return zip(files, otherFiles).allSatisfy { FileManager.default.contentsEqual(atPath: $0.path, andPath: $1.path) }
    }
}

// MARK: - The words for it

extension Courier {
    /// Returns what the row says of a refusal: always Wink's own words, never those of the other side.
    private func words(for refusal: Refusal, isOverByteLimit: Bool = false) -> String {
        let words: String.LocalizationValue
        let limits = SessionPolicy.display
        switch refusal.reason {
        case .overCap where refusal.limit == .files, .other where refusal.limit == .files:
            words = "Daily file transfer quota reached. Your attachment is kept."
        case .overCap:
            words = "The Wink Cloud upload limit was reached. Try a smaller attachment or send it later."
        case .tooLarge where refusal.code == Refusal.Code.messageTooLarge:
            words = "This message is too long to send."
        case .tooLarge:
            words = "The file is too large. Try a smaller attachment."
        case .mediaTooLong:
            words = "Recordings can last up to \(limits.videoSeconds) seconds and voice notes up to \(limits.audioSeconds) seconds."
        case .invalidMedia:
            words = "Wink could not read this attachment. Try another file."
        case .notPaired:
            words = "Check the pairing in Wink settings."
        case .notActive:
            words = "The Wink Cloud account is inactive."
        case .cannotSeal where isOverByteLimit:
            words = "This message exceeds the \(UserText.byteLimit)-byte limit."
        case .cannotSeal where refusal.code == Refusal.Code.textTooLong:
            words = "This message exceeds the \(UserText.limit)-character limit."
        case .cannotSeal:
            words = "Wink could not encrypt this task."
        case .other, .tooManyOpen:
            words = "Wink Cloud rejected the request."
        case .idTooOld:
            // The queue offers to send it again in place of saying why.
            return ""
        }
        #if os(iOS)
        return L(words)
        #else
        return String(localized: words)
        #endif
    }
}
