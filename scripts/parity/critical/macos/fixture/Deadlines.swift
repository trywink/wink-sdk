import Foundation

extension RelayDevice {
    // Real per-ID backoff history puts attempt three in 16...32s and attempt one in 4...8s.
    func primeLongWait(_ id: String) {
        for _ in 0..<2 {
            _ = backoff.holdBack(id)
            backoff.endWait(of: id)
        }
    }
}

extension Probe {
    @MainActor static func deadlines(_ folder: URL, _ device: RelayDevice, _ first: String) async throws {
        let outbox = Courier(folder: folder)
        guard let second = outbox.send(text: "other task", attachments: []), first != second else { throw Failure(line: #line) }
        let ids = [first, second]
        let courier = Courier(folder: folder, transport: device)
        _ = await courier.connectedTransport()
        try await device.authorize()
        _ = await device.refresh()
        for _ in 0..<100 {
            if await device.isOnline { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        try check(await device.isOnline)
        let slow = ProcessInfo.processInfo.environment["LONG_FIRST"] == "1" ? first : second
        courier.clockOffset = slow == first ? -90 : 90
        print("offset", courier.clockOffset)
        await device.primeLongWait(slow)
        await courier.setDeliveryActive(true)
        var dates = [String: Date]()
        for id in ids {
            try check(courier.failedAttempts[id] == 1)
            guard let date = await device.backoff.wait(of: id) else { throw Failure(line: #line) }
            dates[id] = date
            print("due", id, date.timeIntervalSince1970)
        }
        guard let early = dates.values.min(), let late = dates.values.max() else { throw Failure(line: #line) }
        try check(early > Date() && late.timeIntervalSince(early) > 1 && dates[slow] == late)
        print("initialWake", courier.wakeDeadline?.timeIntervalSince1970 ?? -1)
        try check(courier.wakeDeadline == early.addingTimeInterval(courier.clockOffset))
        var observed = Set<String>()
        while Date() < late.addingTimeInterval(3) && observed.count < ids.count {
            try await Task.sleep(for: .milliseconds(25))
            for id in ids where !observed.contains(id) && courier.record.contains(id, in: .sent) {
                observed.insert(id)
                print("sent", id, Date().timeIntervalSince1970, "wake", courier.wakeDeadline?.timeIntervalSince1970 ?? -1)
            }
        }
        await courier.finishRound()
        for id in ids {
            print("final", id, courier.record.contains(id, in: .sent), "held", await device.holds(id))
        }
        try check(await device.isOnline)
        try check(observed == Set(ids))
        for id in ids {
            try check(!courier.record.contains(id, inAnyOf: .failed, .expired))
            try check(courier.failedAttempts[id] == nil)
        }
        await courier.setDeliveryActive(false)
        print("PASS concurrent 1")
    }
}
