import Foundation
import WinkProtocol

/// What is left of a send or an edit that Wink Cloud refused: its files made again, another identifier, or the answer that ends it.
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Returns how a submission that was refused went, once what cannot be used again is gone.
    func outcome(of failure: RelayFailure, for submission: inout Submission) async -> Outcome {
        if failure.status == 400, failure.code == Refusal.MediaError.invalid.rawValue {
            // What was already accepted is accepted again without looking at its files, so it was not.
            if submission.isEnvelopeOut {
                submission.mayHaveArrived = false
                submission.flight.resealed = nil
            }
            // An upload that goes on from before can be refused by limits that have changed since.
            if let index = submission.resumedAttachment, canPrepareAgain(index, of: submission) {
                return await submitPreparingAgain(index, of: &submission)
            }
        }
        // A resumed file can fail completion before the first envelope ever leaves.
        // Allow one new reservation for this attachment, retaining the original source hash.
        if failure.status == 400, failure.code == "bad_file", !submission.isEdit,
            !submission.wasHanded, !submission.isEnvelopeOut, !submission.mayHaveArrived
        {
            guard let index = submission.resumedAttachment, canPrepareAgain(index, of: submission) else {
                // A fresh or already renewed upload failed. Let the user retry from the outbox.
                try? FileManager.default.removeItem(at: submission.folder)
                return .refused(Refusal(.other, code: failure.code))
            }
            do {
                try removeUpload(index, of: submission)
                submission.flight.renewedMedia = (submission.flight.renewedMedia ?? []).union([index])
                try submission.save()
            } catch {
                return backoff.holdBack(submission.id)
            }
            return backoff.holdBack(submission.id)
        }
        if let outcome = outcomeOfIdentifier(after: failure, for: &submission) { return outcome }
        if submission.isFirstPost, failure.status == 400, failure.code == "bad_file" { return uploadAgain(submission) }
        if submission.isFirstPost, failure.deniedBeforeAdmission {
            submission.flight.resealed = nil
            noteNotAdmitted(&submission)
        }
        return end(submission, after: failure)
    }

    /// Returns how it went when the refusal is about its identifier.
    private func outcomeOfIdentifier(after failure: RelayFailure, for submission: inout Submission) -> Outcome? {
        guard !submission.isEdit else { return nil }
        if submission.isEnvelopeOut {
            let isTaken = failure.status == 409 && failure.code == "id_taken"
            // It had arrived before its bytes were lost. With another identifier the computer would do it twice.
            if isTaken, submission.flight.resealed == true { return .accepted(expires: submission.rememberedUntil) }
            if let clockOffset = failure.clockOffset(ifNeverTaken: submission.id, isFirstPost: submission.isFirstPost) {
                submission.flight.wire = nil
                submission.flight.resealed = nil
                noteNotAdmitted(&submission)
                return .newID(clockOffset: clockOffset)
            }
        }
        guard let outcome = failure.finalOutcome(isFirstPost: submission.isFirstPost) else { return nil }
        try? FinalAnswer(outcome).save(to: submission.flightFile)
        return outcome
    }

    /// Ends a submission that was refused for what it is, unless the refusal says when to try again.
    private func end(_ submission: Submission, after failure: RelayFailure) -> Outcome {
        let outcome = failure.outcome(isEdit: submission.isEdit, mayHaveArrived: !submission.isFirstPost)
        if !submission.isEdit, case .refused = outcome, let mediaError = Refusal.MediaError(rawValue: failure.code) {
            // One that may have arrived is not offered to be discarded here.
            let answer: FinalAnswer = submission.mayHaveArrived ? .gone : .media(mediaError)
            try? answer.save(to: submission.flightFile)
            return answer.outcome
        }
        if outcome != .unreachable, failure.status != 429 { try? FileManager.default.removeItem(at: submission.folder) }
        return failure.isOfTheService ? backoff.serviceFailed(submission.id) : outcome
    }
}

extension RelayFailure {
    /// What the relay rejects before accepting an envelope.
    ///
    /// It says nothing about an earlier, uncertain attempt.
    fileprivate var deniedBeforeAdmission: Bool {
        isAccountBlock || (status == 429 && ["rate_limited", "too_many_open", "over_cap", Refusal.Code.fileBudget].contains(code))
    }
}

// MARK: - The files again

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Leaves the files to be uploaded again under the same identifier, because Wink Cloud no longer has one of them.
    private func uploadAgain(_ submission: Submission) -> Outcome {
        guard let flight = Flight.uploadingAgain(submission.instruction, sourceHashes: submission.flight.sourceHashes) else {
            return .gone
        }
        do {
            for index in (submission.instruction.attachments ?? []).indices { try removeUpload(index, of: submission) }
            try JSONEncoder().encode(flight).write(to: submission.flightFile, options: .winkAtomic)
        } catch {
            return .gone
        }
        return backoff.holdBack(submission.id)
    }

    /// Whether an attachment can be prepared once more from the original.
    private func canPrepareAgain(_ index: Int, of submission: Submission) -> Bool {
        let hasBeenRenewed = submission.flight.renewedMedia?.contains(index) == true
        guard !hasBeenRenewed, let name = submission.instruction.attachments?[index].name else { return false }
        return submission.files.contains { $0.lastPathComponent == name && FileManager.default.isReadableFile(atPath: $0.path) }
    }

    private func submitPreparingAgain(_ index: Int, of submission: inout Submission) async -> Outcome {
        do {
            try removeUpload(index, of: submission)
            submission.flight.renewedMedia = (submission.flight.renewedMedia ?? []).union([index])
            submission.flight.refusedBeforeAdmission = true
            try submission.save()
        } catch {
            return backoff.holdBack(submission.id)
        }
        return await submit(submission.instruction, files: submission.files, isEdit: submission.isEdit)
    }

    private func removeUpload(_ index: Int, of submission: Submission) throws {
        let folder = submission.uploadFolder(of: index)
        if FileManager.default.fileExists(atPath: folder.path) { try FileManager.default.removeItem(at: folder) }
    }
}
