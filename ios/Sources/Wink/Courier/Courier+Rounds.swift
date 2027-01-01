import Foundation
import WinkProtocol

// MARK: - A round

extension Courier {
    /// Does a round with the other side: what waits goes, and then what is new comes.
    ///
    /// It ends when what has files ended too. Asked for while a round goes on, another one follows for the rest.
    ///
    /// - Returns: Whether the other side was reached.
    @discardableResult
    func refresh() async -> Bool {
        if upload == nil && round == nil { uploaded = [] }
        let wasReached = await joinRound()
        await finish()
        return wasReached
    }

    /// Waits for what is going on to end, without the transport that it began with.
    func finishRound() async {
        #if os(iOS)
        relaySubmission?.task.cancel()
        #endif
        await finish()
    }

    /// Waits until nothing goes: what has files, and the round that follows it.
    private func finish() async {
        while true {
            if let upload {
                await upload.value
            } else if let round {
                _ = await round.value
            } else {
                return
            }
        }
    }

    /// Joins the round going on, or starts one, which goes on while there is something that it has not looked at.
    private func joinRound() async -> Bool {
        if let round { return await round.value }
        let task = Task {
            // An instruction may be sent after the round looked at the outbox. Only that starts another pass, and never that the other side
            // was not reached.
            var wasReached = false
            repeat {
                deliveryDue = false
                let lookedAt = requested
                wasReached = await deliverAndReceive()
                if !requested.isDisjoint(with: lookedAt) {
                    requested.subtract(lookedAt)
                    activityChanged()
                }
            } while !requested.isEmpty || deliveryDue
            round = nil
            return wasReached
        }
        round = task
        return await task.value
    }

    private func deliverAndReceive() async -> Bool {
        clearFinished()
        guard let transport = await connectedTransport() else { return false }
        expire()
        if #available(macOS 26, iOS 26, *), let relay = transport as? RelayDevice {
            guard pairing != .revoked else { return false }
            if let blockedUntil, blockedUntil > Date() {
                scheduleUnblock(at: blockedUntil)
                return false
            }
            if pairing == .paired, !testingConnection, !hasDeliveryWork {
                tidy()
                await relay.idle()
                return false
            }
            resting = false
            _ = await relay.refresh()
        }
        await deliver(transport)
        tidy()
        return await transport.refresh()
    }

    /// Finishes the changes of identifier that were cut short, and deletes what withdrawals left in the outbox while the transport read it.
    private func tidy() {
        finishRenaming()
        for id in record.ids(in: .outbox) where !handing.contains(id) && !record.isWithdrawn(id) && !record.hasManifest(id) {
            // Resume settlement if expiry was persisted just before termination.
            if record.contains(id, in: .failed),
                !record.contains(id, inAnyOf: .received, .sent, .ended, .done),
                let saved = record.document(of: id, in: .handed)?.instruction,
                saved.id == id, saved.retryOf != nil
            {
                // A stop between the two writes in fail leaves only the empty failure.
                // Recheck the unanswered deadline and parent before completing expiry.
                if !record.contains(id, in: .expired) {
                    guard record.data(of: id, in: .failed) == Data(),
                        !record.contains(id, inAnyOf: .tooOld, .rejectedMedia, .rejectedText),
                        let created = WinkProtocol.time(of: id),
                        created.addingTimeInterval(Self.maximumIDAge) < retryNow().addingTimeInterval(clockOffset)
                    else { continue }
                    if let parent = saved.thread ?? saved.refersTo,
                        WinkProtocol.isValidID(parent), awaitsResend(parent)
                    {
                        continue
                    }
                    guard record.add(id, to: .expired) else { continue }
                }
                settle(id)
            }
            // An interrupted rewrite can leave the retry link only in the handover.
            if record.wasHanded(id) || record.wasReceived(id) {
                guard let saved = record.document(of: id, in: .sent) ?? record.document(of: id, in: .handed),
                    saved.instruction.id == id, saved.instruction.retryOf == nil
                else { continue }
            }
            record.remove(id, from: .outbox)
        }
    }
}

// MARK: - Files

extension Courier {
    /// Starts sending one with files, by itself.
    ///
    /// Once it is answered, a round follows for what waited for it: its conversation, its edit, its withdrawal and the next one with files.
    func startUpload(_ id: String, _ transport: any WinkTransport) {
        uploaded.insert(id)
        handing.insert(id)
        upload = Task {
            let outcome = await hand(id, to: transport)
            handing.remove(id)
            if case .accepted? = outcome { uploaded.remove(id) }
            upload = nil
            if round != nil { deliveryDue = true }
            _ = await joinRound()
            await upload?.value
        }
    }
}

// MARK: - Rounds that start by themselves

extension Courier {
    /// Says whether the app is on the screen: only then do rounds start by themselves.
    func setDeliveryActive(_ isActive: Bool) async {
        automaticDelivery = isActive
        cancelWake()
        if isActive { await resumeDelivery() }
    }

    /// Does a round because something is due, also when the round going on may have passed over it.
    func resumeDelivery() async {
        guard automaticDelivery, transport != nil else { return }
        if round != nil { deliveryDue = true }
        await refresh()
    }

    /// The transport enforces its block against the device clock.
    ///
    /// The wake timer uses the relay clock.
    func scheduleUnblock(at date: Date) {
        guard date != .distantFuture, hasDeliveryWork else { return }
        scheduleWake(at: date.addingTimeInterval(clockOffset))
    }

    /// Starts a round when a limit ends.
    ///
    /// One wake serves all that is due then, and an earlier one takes the place of a later one.
    ///
    /// - Parameter deadline: When it ends, by the other side's clock.
    func scheduleWake(at deadline: Date) {
        guard automaticDelivery, transport != nil else { return }
        let delay = deadline.timeIntervalSince(retryNow().addingTimeInterval(clockOffset))
        // Compare timers on the device clock even when a relay correction changed the offset.
        let localDeadline = deadline.addingTimeInterval(-clockOffset)
        let isSooner = localWakeDeadline.map { $0 > localDeadline } ?? true
        guard delay > 0, isSooner else { return }

        cancelWake()
        localWakeDeadline = localDeadline
        wakeDeadline = deadline
        wake = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            guard !Task.isCancelled, let self else { return }
            self.localWakeDeadline = nil
            self.wakeDeadline = nil
            self.wake = nil
            await self.resumeDelivery()
        }
    }

    func cancelWake() {
        wake?.cancel()
        wake = nil
        localWakeDeadline = nil
        wakeDeadline = nil
    }
}
