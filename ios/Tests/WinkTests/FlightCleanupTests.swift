import Foundation
import Testing
import WinkProtocol
import WinkSealed

@testable import Wink

@MainActor @Test func terminalFlightsLeaveNoJournal() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let fm = FileManager.default
    let root = testFolder.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let host = try Identity()
    let phone = try Identity()
    let state = RelayState(
        origin: "https://relay.example",
        channel: Data(count: 16),
        kid: phone.keys.kid.relayHex,
        signing: host.keys.signing,
        receiving: host.keys.receiving
    )
    let device = try RelayDevice(folder: root, state: state, identity: phone)
    await device.confirmEnrolment()
    let item = Instruction(text: "private", attachments: [.init(name: "capture.png", contentType: "image/png", size: 5)])
    let post = root.appendingPathComponent(state.kid + "-post-" + item.id)
    #expect(await device.send(item, files: []) == .refused(.init(.cannotSeal)))
    #expect(!fm.fileExists(atPath: post.path))

    let edit = root.appendingPathComponent(state.kid + "-edit-" + item.id)
    let old = root.appendingPathComponent(host.keys.kid.relayHex + "-post-" + item.id)
    let orphan = root.appendingPathComponent(state.kid + "-post-" + Instruction(text: "old").id)
    for url in [post, edit, old, orphan] {
        try fm.createDirectory(at: url, withIntermediateDirectories: true)
        try Data([1]).write(to: url.appendingPathComponent("flight.json"))
    }
    let transport: any WinkTransport = device
    transport.sweepFlights(keeping: [item.id])
    #expect(!fm.fileExists(atPath: old.path))
    #expect(!fm.fileExists(atPath: orphan.path))
    #expect(fm.fileExists(atPath: post.path))
    #expect(fm.fileExists(atPath: edit.path))
    transport.release(item.id)
    #expect(!fm.fileExists(atPath: post.path))
    #expect(!fm.fileExists(atPath: edit.path))
}

@MainActor @Test func courierReleasesAbandonedFlightsOffline() async throws {
    guard #available(macOS 26, iOS 26, *) else { return }
    let fm = FileManager.default
    let root = testFolder.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let relay = root.appendingPathComponent(".relay")
    let host = try Identity()
    let phone = try Identity()
    let state = RelayState(
        origin: "https://relay.example",
        channel: Data(count: 16),
        kid: phone.keys.kid.relayHex,
        signing: host.keys.signing,
        receiving: host.keys.receiving
    )
    let device = try RelayDevice(folder: relay, state: state, identity: phone)
    let t = TestTransport(journals: device)
    await t.answer(.unreachable)
    let c = Courier(folder: root, transport: t)
    let withdrawn = try #require(c.send(text: "withdraw", attachments: []))
    let received = try #require(c.send(text: "receive", attachments: []))
    let failed = try #require(c.send(text: "fail", attachments: []))
    await c.refresh()

    func seed(_ id: String, kid: String? = nil) throws -> URL {
        let path = relay.appendingPathComponent((kid ?? state.kid) + "-post-" + id)
        let part = path.appendingPathComponent("0")
        try fm.createDirectory(at: part, withIntermediateDirectories: true)
        for file in ["flight.json", "0/parts.json", "0/ciphertext"] {
            try Data([1]).write(to: path.appendingPathComponent(file))
        }
        return path
    }
    let a = try seed(withdrawn)
    let b = try seed(received)
    let d = try seed(failed)
    let expired = WinkProtocol.makeID(at: Date().addingTimeInterval(-Courier.maximumIDAge - 60))
    let box = c.record.file(expired, in: .outbox)
    try fm.createDirectory(at: box, withIntermediateDirectories: true)
    try WinkProtocol.encoder().encode(Instruction(id: expired, text: "old")).write(to: box.appendingPathComponent(Layout.manifest))
    let e = try seed(expired)
    let orphan = try seed(WinkProtocol.makeID())
    let old = try seed(received, kid: host.keys.kid.relayHex)
    let outside = root.appendingPathComponent("outside")
    try fm.createDirectory(at: outside, withIntermediateDirectories: true)
    let sentinel = outside.appendingPathComponent("keep")
    try Data([42]).write(to: sentinel)
    try fm.createSymbolicLink(at: a.appendingPathComponent("link"), withDestinationURL: outside)
    let restored = Courier(folder: root, transport: t)
    for url in [old, orphan] { #expect(!fm.fileExists(atPath: url.path)) }
    for url in [a, b, d, e] { #expect(fm.fileExists(atPath: url.path)) }
    await restored.refresh()
    #expect(!fm.fileExists(atPath: e.path))
    #expect(fm.fileExists(atPath: a.path))
    #expect(restored.take(.receipts([Receipt(id: received, state: .received)])))
    #expect(!fm.fileExists(atPath: b.path))
    restored.withdraw(withdrawn)
    await restored.refresh()
    #expect(!fm.fileExists(atPath: a.path))
    #expect(fm.fileExists(atPath: sentinel.path))
    await t.answer(.gone)
    await restored.refresh()
    #expect(!fm.fileExists(atPath: d.path))
    #expect(restored.record.contains(failed, in: .failed))
    #expect(restored.record.contains(withdrawn, in: .ended))
}
