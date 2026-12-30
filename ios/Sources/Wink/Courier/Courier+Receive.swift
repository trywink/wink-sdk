import Foundation
import WinkProtocol

/// What comes back, written in the record as the queue reads it.
extension Courier {
    /// Writes down what the other side said, and says that something changed.
    ///
    /// - Returns: False when some of it could not be written, and so the transport must say it again.
    @discardableResult
    func take(_ inbound: Inbound) -> Bool {
        var isKept = true
        switch inbound {
        case .receipts(let receipts): isKept = take(receipts)
        case .entries(let entries): isKept = take(entries)
        case .presence(let presence): isKept = write(presence)
        case .link(let link): take(link)
        case .host(let host): take(host)
        case .pairing(let pairing): take(pairing)
        case .resting:
            resting = true
            link = nil
            // A cached light can be displayed but cannot release a queued reply.
            needsHost = true
        case .usage(let usage):
            remember {
                $0.usage = usage
                $0.checked = .now
            }
        case .aliases(let names): remember { $0.aliases = names }
        case .blocked(let date):
            blockedUntil = date
            cancelWake()
            if let date {
                scheduleUnblock(at: date)
            } else if hasDeliveryWork {
                resumeSoon()
            }
        }
        keepLight()
        if link?.reached == true, !resting {
            remember {
                $0.checked = .now
                $0.signed = host.attendance?.heard ?? $0.signed
            }
        }
        changed()
        return isKept
    }
}

// MARK: - The connection

extension Courier {
    private func take(_ link: Link) {
        resting = false
        if link.reached { blockedUntil = nil } else { needsHost = true }
        let isBack = link.reached && self.link?.reached != true
        if link.reached, self.link?.reached != true {
            heardAgent = false
            // The agent's word comes a moment after the connection, and until then the light shows what it showed.
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(LastLight.settlingTime))
                self?.changed()
            }
        }
        self.link = link
        if isBack { resumeSoon() }
    }

    private func take(_ news: HostPresence) {
        if let connected = news.connected {
            let isBack = connected && (needsHost || host.connected != true)
            needsHost = false
            host.take(connected: connected, since: news.since)
            if isBack { resumeSoon() }
        }
        if let attendance = news.attendance {
            host.attendance = attendance
            heardAgent = true
        }
        if let handles = news.handles { host.handles = handles }
    }

    private func take(_ pairing: Pairing) {
        let wasJustEnrolled = self.pairing == .unpaired && pairing == .paired
        self.pairing = pairing
        if pairing == .revoked {
            blockedUntil = nil
            cancelWake()
        }
        if wasJustEnrolled { resumeSoon() }
    }

    private func resumeSoon() {
        guard automaticDelivery else { return }
        Task { [weak self] in await self?.resumeDelivery() }
    }

    private func write(_ presence: Presence) -> Bool {
        let file = record.root.appendingPathComponent(Layout.presence)
        let written: Void? = try? WinkProtocol.encoder().encode(presence).write(to: file, options: .winkAtomic)
        return written != nil
    }
}

// MARK: - The conversations

extension Courier {
    private func take(_ entries: [ThreadEntry]) -> Bool {
        var areAllKept = true
        for entry in entries where WinkProtocol.isValidID(entry.id) && WinkProtocol.isValidID(entry.thread) {
            if let step = step(in: entry), !write(step) { areAllKept = false }
            if !write(entry) { areAllKept = false }
        }
        return areAllKept
    }

    /// Returns the receipt that a step of the agent stands for.
    private func step(in entry: ThreadEntry) -> Receipt? {
        guard entry.kind == .step, let id = entry.about, WinkProtocol.isValidID(id), !record.contains(id, in: .ended) else { return nil }
        return Receipt(id: id, state: .working, at: entry.at, by: entry.by, step: entry.text)
    }

    /// Writes an entry, which never changes once it is there.
    private func write(_ entry: ThreadEntry) -> Bool {
        let file = record.folder(of: .thread).appendingPathComponent(entry.id + ".json")
        guard !FileManager.default.fileExists(atPath: file.path) else { return true }
        let written: Void? = try? WinkProtocol.encoder().encode(entry).write(to: file, options: .winkAtomic)
        return written != nil
    }
}

// MARK: - The receipts

extension Courier {
    private func take(_ receipts: [Receipt]) -> Bool {
        var areAllKept = true
        for receipt in receipts where WinkProtocol.isValidID(receipt.id) && !record.contains(receipt.id, in: .ended) {
            if !write(receipt) { areAllKept = false }
        }
        return areAllKept
    }

    /// Writes a receipt, dated as it says.
    ///
    /// Any of them says that the computer has the instruction. The end takes the place of the step and of any other end, and no step comes
    /// after the end.
    ///
    /// - Returns: Whether all of it was written.
    private func write(_ receipt: Receipt) -> Bool {
        let id = receipt.id
        history[id] = nil
        if !record.wasReceived(id), !record.add(id, to: .received) { return false }
        if !handing.contains(id) { settle(id) }
        guard takeBackLocalEnd(of: id) else { return false }

        let note = receipt.note ?? ""
        switch receipt.state {
        case .received:
            return true
        case .working:
            if record.contains(id, inAnyOf: .done, .failed) { return true }
            return record.write(note: note, of: id, in: .working, at: receipt.at)
        case .done:
            guard record.write(note: note, of: id, in: .done, at: receipt.at) else { return false }
            record.write(title: receipt.title, of: id)
            record.remove(id, from: .working, .failed)
            return true
        case .failed:
            guard record.write(note: note, of: id, in: .failed, at: receipt.at) else { return false }
            record.write(reasonOf: receipt)
            record.remove(id, from: .working, .done)
            return true
        }
    }

    /// Takes back an end that was noted here with no word of the computer, now that there is one.
    ///
    /// - Returns: Whether nothing is left of it, also after a restart. Only then may the receipt be acknowledged.
    private func takeBackLocalEnd(of id: String) -> Bool {
        let localEnds: [CourierRecord.Section] = [.expired, .tooOld, .rejectedMedia, .rejectedText]
        for section in localEnds where record.contains(id, in: section) {
            do {
                if record.contains(id, in: .failed) { try FileManager.default.removeItem(at: record.file(id, in: .failed)) }
                try FileManager.default.removeItem(at: record.file(id, in: section))
            } catch {
                return false
            }
        }
        return true
    }
}
