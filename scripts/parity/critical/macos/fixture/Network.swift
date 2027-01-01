import CryptoKit
import Foundation
import WinkProtocol
import WinkSealed

extension Probe {
    @MainActor static func network() async throws {
        func required<T>(_ value: T?, line: Int = #line) throws -> T {
            guard let value else { throw Failure(line: line) }
            return value
        }
        func decodeHex(_ string: String) throws -> Data {
            var s = string[...]
            var data = Data()
            while !s.isEmpty {
                data.append(try required(UInt8(s.prefix(2), radix: 16)))
                s = s.dropFirst(2)
            }
            return data
        }
        let args = CommandLine.arguments
        let root = URL(fileURLWithPath: args[3], isDirectory: true)
        let origin = "http://127.0.0.1:" + String(try required(UInt16(args[4])))
        let scenario = args[5]
        let phase = try required(Int(args[6]))
        let first = phase == (scenario.hasPrefix("media") ? 2 : 1)
        let media = scenario.hasPrefix("media")
        let peer = args[1] == "receiver"
        let own = try Identity(seeds: FileHandle.standardInput.readDataToEndOfFile())
        func file(_ name: String) -> URL { root.appendingPathComponent(name) }
        let mine = peer ? "host" : "phone"
        let other = peer ? "phone" : "host"
        try own.keys.signing.write(to: file(mine + "Sign"), options: .atomic)
        try own.keys.receiving.write(to: file(mine + "Recv"), options: .atomic)
        func waitFor(_ name: String) async throws {
            for _ in 0..<18000 {
                if FileManager.default.fileExists(atPath: file(name).path) { return }
                try await Task.sleep(for: .milliseconds(50))
            }
            throw Failure(line: #line)
        }
        try await waitFor(other + "Recv")
        let remote = try PublicKeys(signing: Data(contentsOf: file(other + "Sign")), receiving: Data(contentsOf: file(other + "Recv")))
        let phoneKeys = peer ? remote : own.keys
        let channel = Data(SHA256.hash(data: phoneKeys.signing).prefix(16))
        let config = URLSessionConfiguration.ephemeral
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.connectionProxyDictionary = [:]
        config.timeoutIntervalForResource = 10
        let session = URLSession(configuration: config, delegate: RelayDelegate(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let folder = file("sender")
        let device: RelayDevice
        let task: Instruction
        let multipart = scenario.hasPrefix("media")
        let inputs =
            multipart ? [("large.mp4", "video/mp4")] : [("still.png", "image/png"), ("voice.m4a", "audio/mp4"), ("clip.mp4", "video/mp4")]
        let files = media ? inputs.map { URL(fileURLWithPath: args[2]).appendingPathComponent("evidence/media/" + $0.0) } : []
        let originals = try files.map { try Data(contentsOf: $0) }
        if peer {
            try await waitFor("posted")
            let (wire, response) = try await session.data(from: try required(URL(string: origin + "/peer/inbox")))
            try check((response as? HTTPURLResponse)?.statusCode == 200)
            let trust = Trust.host(devices: [phoneKeys])
            @MainActor func download(_ decoded: Instruction) async throws {
                try check(
                    WinkProtocol.isValidID(decoded.id) && decoded.text == scenario && (decoded.attachments?.count ?? 0) == files.count
                )
                for (i, item) in (decoded.attachments ?? []).enumerated() {
                    guard let blob = item.file else { throw Failure(line: #line) }
                    try check(blob.id.count == 32 && blob.id.allSatisfy { $0.isNumber })
                    struct Plan: Decodable {
                        let url: String
                        let expires: Int64
                        let mediaType: String
                    }
                    let lookup = try required(URL(string: origin + "/files/" + blob.id))
                    let (json, status) = try await session.data(from: lookup)
                    try check((status as? HTTPURLResponse)?.statusCode == 200)
                    let plan = try JSONDecoder().decode(Plan.self, from: json)
                    try check(plan.url == origin + "/download/" + blob.id && plan.mediaType == "video")
                    try check(plan.expires > Int64(Date().timeIntervalSince1970 * 1000))
                    let (data, response) = try await session.data(from: try required(URL(string: plan.url)))
                    try check(data.count == blob.size)
                    try check((response as? HTTPURLResponse)?.statusCode == 200)
                    let plain = try SealedFile.open(data, key: decodeHex(blob.key), sha256: decodeHex(blob.sha256))
                    try check(plain == originals[i] && item.name == inputs[i].0)
                    var deletion = URLRequest(url: lookup)
                    deletion.httpMethod = "DELETE"
                    let (_, deleted) = try await session.data(for: deletion)
                    try check((deleted as? HTTPURLResponse)?.statusCode == 204)
                    print("matched", item.name, plain.count, Data(SHA256.hash(data: plain)).relayHex)
                }
            }
            let opened = try own.open(wire, channel: channel, trust: trust, now: .now, seen: [], latestForgotten: nil)
            let decoded = try WinkProtocol.decoder().decode(Instruction.self, from: opened.document)
            task = decoded
            try await download(decoded)
            print("received", task.id, Data(SHA256.hash(data: wire)).relayHex)
            for n in 3...4 {
                let receipt = Receipt(id: task.id, state: n == 3 ? .received : .done, reply: n == 3 ? nil : "finished")
                let bytes = try own.seal(
                    WinkProtocol.encoder().encode(receipt),
                    kind: .receipt,
                    state: receipt.state.envelopeState,
                    channel: channel,
                    id: WinkProtocol.makeID(),
                    about: task.id,
                    recipients: [phoneKeys]
                )
                var req = URLRequest(url: try required(URL(string: origin + "/peer/" + String(n))))
                req.httpMethod = "POST"
                let (_, ack) = try await session.upload(for: req, from: bytes)
                try check((ack as? HTTPURLResponse)?.statusCode == 204)
            }
            try Data().write(to: file("ready"))
            print("PASS receiver", task.id)
            return
        }
        if phase == 1 {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            var state = RelayState(
                origin: origin,
                channel: channel,
                kid: phoneKeys.kid.relayHex,
                signing: remote.signing,
                receiving: remote.receiving
            )
            state.presence = .now
            state.attendance = .init(at: .now, attended: true)
            state.handles = .init(captures: true, recordings: true, voice: true)
            device = try RelayDevice(folder: folder, state: state, identity: own, session: session)
            try await device.persist()
            let outbox = Courier(folder: folder)
            guard let id = outbox.send(text: scenario, attachments: files),
                let queued = outbox.record.instruction(id)
            else { throw Failure(line: #line) }
            task = queued
            try JSONEncoder().encode(task).write(to: file("task"))
            try Data(task.id.utf8).write(to: file("id"))
            if scenario == "concurrent" { return try await deadlines(folder, device, task.id) }
        } else {
            task = try JSONDecoder().decode(Instruction.self, from: Data(contentsOf: file("task")))
            device = try RelayDevice.restore(
                folder,
                keys: RelayKeys(save: { _, _ in fatalError() }, read: { _ in own.seeds }),
                session: session
            )
            try check(device.diagnosticOrigin == origin)
        }
        let courier = Courier(folder: folder, transport: phase == 2 ? device : nil)
        if phase == 2 {
            _ = await courier.connectedTransport()
            try await device.authorize()
            _ = await device.refresh()
            for _ in 0..<100 {
                if await device.isOnline { break }
                try await Task.sleep(for: .milliseconds(50))
            }
            try check(await device.isOnline)
            print("connectedBeforeHand")

        }
        print("start", scenario, phase, task.id, "cursor", await device.state.after)
        if (media && phase <= 3) || phase == 1 {
            if multipart && phase > 1 {
                let sub = device.flightFolder(of: task.id, isEdit: false).appendingPathComponent("0")
                let saved = try RelayDevice.Upload.saved(in: sub)
                if phase == 2 {
                    try check(saved?.tags.count == 1 && saved?.partCount == 2)
                    try check(try required(saved).hasSealedBytes(in: sub))
                } else {
                    try check(saved == nil)
                    let path = sub.deletingLastPathComponent().appendingPathComponent("flight.json")
                    let record = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: path))
                    try check(record.sourceHashes?["large.mp4"] == Data(SHA256.hash(data: originals[0])))
                    if scenario == "mediaBadComplete" { try check(record.renewedMedia == [0]) }
                    print("verifiedOriginalDigest", task.id)
                }
                print("restoredParts", saved?.tags.count ?? 0)
            } else if phase > 1 {
                let journal = device.flightFolder(of: task.id, isEdit: false).appendingPathComponent("flight.json")
                let saved = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: journal))
                try check(try saved.wire == Data(contentsOf: file("post")))
                try check(saved.source == task && saved.refusedBeforeAdmission != true)
                print("journalBeforeRetry", phase)
            }
            if phase != 2 { try await device.authorize() }
            try check(courier.record.instruction(task.id) == task)
            let fullRound = phase == 2 && ProcessInfo.processInfo.environment["FULL_ROUND"] == "1"
            let result: Outcome?
            if fullRound {
                // Activate once, before the resumed upload. Never reset a pending wake.
                courier.clockOffset = ProcessInfo.processInfo.environment["DOUBLE"] == "1" ? -90 : 90
                print("offset", courier.clockOffset)
                await courier.setDeliveryActive(true)
                print("initialRoundFinished")
                result = nil
            } else {
                if phase == 2 { courier.automaticDelivery = true }
                result = await courier.hand(task.id, to: device)
            }
            @MainActor func inspectFailure(_ stage: Int) throws {
                let reopened = Courier(folder: folder)
                try check(reopened.record.contains(task.id, in: .failed))
                try check(!reopened.record.contains(task.id, in: .sent))
                try check(!FileManager.default.fileExists(atPath: file("post").path))
                let expired = reopened.record.contains(task.id, in: .expired)
                let canRetry = reopened.canSendAgain(task)
                let retry = reopened.retry(task.id)
                print("failure", stage, "failed=true sent=false expired", expired, "canRetry", canRetry, "retry", retry ?? "nil")
                guard !expired, canRetry, let retry, retry != task.id,
                    let copy = reopened.record.instruction(retry), copy.retryOf == task.id,
                    reopened.retry(task.id) == nil
                else { throw Failure(line: #line) }
                let copies = reopened.record.files(of: copy)
                try check(copies.count == 1)
                try check(try Data(contentsOf: copies[0]) == originals[0])
                print("manualVerified", retry, originals[0].count)
            }
            if result == .gone || (fullRound && courier.record.contains(task.id, in: .failed)) {
                try check(await device.state.handed[task.id] == nil)
                try inspectFailure(phase)
                throw Failure(line: #line)
            }
            let deadline: Date?
            if fullRound {
                try check(courier.failedAttempts[task.id] == 1)
                deadline = await device.backoff.wait(of: task.id)
            } else {
                guard case .refused(let refusal)? = result else { throw Failure(line: #line) }
                try check(refusal.code == Refusal.Code.retryingAlone)
                deadline = refusal.retryAt
            }
            try check(!courier.record.contains(task.id, inAnyOf: .failed, .expired, .sent))
            try check(!FileManager.default.fileExists(atPath: file("post").path))
            if phase == 1 {
                print("PASS", scenario, phase, "noPost")
                return
            }
            let sub = device.flightFolder(of: task.id, isEdit: false).appendingPathComponent("0")
            try check(try RelayDevice.Upload.saved(in: sub) == nil)
            let path = sub.deletingLastPathComponent().appendingPathComponent("flight.json")
            let record = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: path))
            try check(record.sourceHashes?["large.mp4"] == Data(SHA256.hash(data: originals[0])))
            try check(record.renewedMedia == [0])
            try check(await device.holds(task.id))
            let held = await device.send(task, files: files)
            guard case .refused(let again) = held else { throw Failure(line: #line) }
            try check(again.code == Refusal.Code.retryingAlone)
            let start = Date()
            guard let due = deadline, again.retryAt == due else { throw Failure(line: #line) }
            print("dueSeconds", due.timeIntervalSince(start), "wakeSet", courier.wakeDeadline != nil)
            try check(courier.upload == nil)
            try check(await device.isOnline)
            try String(due.timeIntervalSince1970).write(to: file("renew"), atomically: true, encoding: .utf8)
            try check(courier.wakeDeadline == due.addingTimeInterval(courier.clockOffset))
            if ProcessInfo.processInfo.environment["PAUSE"] == "1" {
                for _ in 0..<4 {
                    try await Task.sleep(for: .milliseconds(350))
                    try check(Date() < due)
                    await courier.setDeliveryActive(false)
                    try check(courier.wakeDeadline == nil)
                    if ProcessInfo.processInfo.environment["FLIP"] == "1" {
                        courier.clockOffset = -courier.clockOffset
                        print("corrected", courier.clockOffset)
                    }
                    await courier.setDeliveryActive(true)
                    print("reactivated", "armed", courier.wakeDeadline == due.addingTimeInterval(courier.clockOffset))
                }
            }
            for _ in 0..<120 {
                try await Task.sleep(for: .milliseconds(100))
                if courier.record.contains(task.id, inAnyOf: .failed, .sent) { break }
            }
            await courier.finishRound()
            let online = await device.isOnline
            print("passiveSeconds", Date().timeIntervalSince(start), "online", online, "held", await device.holds(task.id))
            if courier.record.contains(task.id, in: .failed) {
                try check(await device.resting)
                print("idleAfterFailure")
            } else {
                try check(online)
            }
            try check(Date() >= due)
            await courier.setDeliveryActive(false)
            await device.foreground(false)
            await device.foreground(true, resume: false)
            if courier.record.contains(task.id, in: .failed) {
                try check(await device.state.handed[task.id] == nil)
                try inspectFailure(3)
                print("PASS", scenario, phase, "manual")
                return
            }
            try check(courier.record.contains(task.id, in: .sent))
            try check(!courier.record.contains(task.id, inAnyOf: .failed, .expired))
            print("queueAccepted", task.id)
            let journal = file("snapshot")
            let flight = try JSONDecoder().decode(RelayDevice.Flight.self, from: Data(contentsOf: journal))
            let wire = try Data(contentsOf: file("post"))
            try check(flight.wire == wire && flight.source == task)

            try await waitFor("ready")
        }
        try check(await device.state.after == (first ? 0 : 3))
        if !first { try check(courier.record.wasReceived(task.id)) }
        var events = [String]()
        await device.observe { input in
            if case .receipts(let items) = input { events += items.map { $0.state.rawValue } }
            return courier.take(input)
        }
        await device.poll()
        print("poll", events, "cursor", await device.state.after)
        try check(events == [first ? "received" : "done"])
        try check(await device.state.after == UInt64(first ? 3 : 4))
        try check(await device.state.seen.count == (first ? 1 : 2))
        try check(courier.record.wasReceived(task.id))
        if !first {
            try check(try String(contentsOf: courier.record.file(task.id, in: .done), encoding: .utf8) == "finished")
        }
        print("PASS", scenario, phase)
    }
}
