import Foundation
import WinkProtocol

/// What the courier asks for: a send, an edit or a withdrawal.
@available(iOS 26, macOS 26, *)
extension RelayDevice {
    /// Whether anything may go now.
    var canSend: Bool { isActive && !state.revoked && isEnrolled && blockedUntil <= Date() && backoff.isOver }

    func send(_ instruction: Instruction, files: [URL]) async -> Outcome {
        await submitInTurn(instruction, files: files, isEdit: false)
    }

    func edit(_ instruction: Instruction, files: [URL]) async -> Outcome {
        await submitInTurn(instruction, files: files, isEdit: true)
    }

    /// Submits one unless it must wait, and notes how it went for those that go after it.
    private func submitInTurn(_ instruction: Instruction, files: [URL], isEdit: Bool) async -> Outcome {
        guard canSend else { return .unreachable }
        if let retryAt = backoff.wait(of: instruction.id) { return .refused(.retrying(at: retryAt)) }
        let outcome = await submit(instruction, files: files, isEdit: isEdit)
        backoff.note(outcome, of: instruction.id, isCancelled: Task.isCancelled)
        return outcome
    }

    func holds(_ id: String) async -> Bool {
        backoff.wait(of: id) != nil
    }

    func wasCounted(_ id: String) -> Bool {
        state.counted.contains(id)
    }
}

// MARK: - Withdrawing

@available(iOS 26, macOS 26, *)
extension RelayDevice {
    func withdraw(_ id: String) async -> Outcome {
        guard canSend else { return .unreachable }
        backoff.endWait(of: id)
        let outcome = await deleteEnvelope(id)
        backoff.note(outcome, of: id)
        return outcome
    }

    private func deleteEnvelope(_ id: String) async -> Outcome {
        guard WinkProtocol.isValidID(id) else { return .refused(Refusal(.other)) }
        do {
            _ = try await request("/envelopes/" + id, .delete, as: RelayAnswer.Done.self)
            return .accepted()
        } catch let failure as RelayFailure {
            if failure.status == 404 { return outcomeOfMissing(id) }
            return failure.isOfTheService ? backoff.serviceFailed(id) : failure.outcome(isEdit: true, mayHaveArrived: false)
        } catch {
            return .unreachable
        }
    }

    /// Returns how a withdrawal went when Wink Cloud has nothing of this device with that identifier.
    ///
    /// It says the same of another sender's, which this device was before it paired: one from then is not said to be gone.
    private func outcomeOfMissing(_ id: String) -> Outcome {
        if state.handed[id] != nil { return .gone }
        guard let pairedAt = state.pairedAt, let time = WinkProtocol.time(of: id),
            time >= pairedAt.addingTimeInterval(RelayFailure.clockTolerance)
        else { return .refused(Refusal(.notPaired)) }
        return .gone
    }
}
