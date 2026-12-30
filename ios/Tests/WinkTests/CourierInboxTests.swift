import Foundation
import Testing
import WinkProtocol

@testable import Wink

// What comes from the computer, and how it is written for the queue, the conversations and the light.

/// A receipt that comes before the mark that it went is written (the app killed after the other side kept it): what
/// the computer has does not go again.
@MainActor @Test func aTaskTheComputerHasDoesNotGoAgain() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    let id = try #require(courier.send(text: "Already there", attachments: []))
    courier.take(.receipts([Receipt(id: id, state: .received)]))
    await courier.refresh()
    await courier.refresh()
    #expect(await transport.sent.isEmpty)
    #expect(await transport.edits.isEmpty)
}

@MainActor @Test func receiptsAreWrittenAsTheQueueReadsThem() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    var told = 0
    courier.changed = { told += 1 }
    let id = try #require(courier.send(text: "Totals", attachments: []))
    let at = Date(timeIntervalSince1970: 1_800_000_000)
    await transport.sayNextRound(.receipts([Receipt(id: id, state: .working, at: at, note: "Reading Bar.swift")]))
    await courier.refresh()
    #expect(note(of: id, in: .received, courier) == "")
    #expect(note(of: id, in: .working, courier) == "Reading Bar.swift")
    #expect(told == 1)
    // A final one takes the place of working, dated as the receipt; a working after it is not written.
    await transport.push(.receipts([Receipt(id: id, state: .done, at: at.addingTimeInterval(60), note: "Totals added")]))
    await transport.push(.receipts([Receipt(id: id, state: .working, at: at.addingTimeInterval(90), note: "Late")]))
    #expect(note(of: id, in: .done, courier) == "Totals added")
    #expect(note(of: id, in: .working, courier) == nil)
    #expect(courier.record.modificationDate(of: id, in: .done) == at.addingTimeInterval(60))
    // Of two finals, the later one stays.
    await transport.push(.receipts([Receipt(id: id, state: .failed, at: at.addingTimeInterval(120), note: "No access")]))
    #expect(note(of: id, in: .failed, courier) == "No access" && note(of: id, in: .done, courier) == nil)
    // An id that cannot be a file name is passed over.
    await transport.push(.receipts([Receipt(id: "../x", state: .done)]))
    #expect(note(of: "../x", in: .done, courier) == nil)
    // Received: it does not go again.
    let sent = await transport.sent.count
    await courier.refresh()
    #expect(await transport.sent.count == sent)
}

@MainActor @Test func entriesAndPresenceAreWrittenAsTheConversationsAndTheLightReadThem() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await courier.refresh()
    // Whole seconds: the protocol writes its dates so.
    let question = ThreadEntry(
        id: "20261206T193512Z-a1b2",
        thread: "20261206T193320Z-9443",
        at: Date(timeIntervalSince1970: 1_796_585_712),
        by: "My agent",
        kind: .question,
        text: "¿Qué significa «auto»?",
        options: ["Solo la primera vez", "Siempre"]
    )
    let broken = ThreadEntry(id: "../nope", thread: "20261206T193320Z-9443", kind: .note, text: "x")
    await transport.push(.entries([question, broken]))
    let box = courier.record.folder(of: .thread)
    let written = try WinkProtocol.decoder().decode(
        ThreadEntry.self,
        from: Data(contentsOf: box.appendingPathComponent(question.id + ".json"))
    )
    #expect(written == question)
    #expect(try FileManager.default.contentsOfDirectory(atPath: box.path) == [question.id + ".json"])
    // Said again, it is not written again.
    var changed = question
    changed.text = "Another"
    await transport.push(.entries([changed]))
    #expect(
        try WinkProtocol.decoder().decode(ThreadEntry.self, from: Data(contentsOf: box.appendingPathComponent(question.id + ".json"))).text
            == question.text
    )
    // The presence, for the light; what is sent while it is fresh is not «offline when created».
    let presence = Presence(agent: "My agent", host: "studio", lastSeen: Date(), waiting: true)
    await transport.push(.presence(presence))
    #expect(courier.record.presence?.agent == "My agent" && courier.record.presence?.attention() == .attended)
    let id = try #require(courier.send(text: "Now", attachments: []))
    #expect(!courier.record.contains(id, in: .madeOffline))
}

@MainActor @Test func onlyTheTransportInPlaceIsHeard() async throws {
    let old = TestTransport()
    let new = TestTransport()
    let courier = makeCourier(old)
    await courier.refresh()
    courier.transport = new
    let id = try #require(courier.send(text: "To the new one", attachments: []))
    await courier.refresh()
    #expect(await new.connections == 1)
    #expect(await new.sent.map(\.instruction.id) == [id])
    #expect(await old.sent.isEmpty)
    await old.push(.presence(Presence(agent: "Old")))
    #expect(courier.record.presence == nil)
    await new.push(.presence(Presence(agent: "New")))
    #expect(courier.record.presence?.agent == "New")
}

/// The light's facts, in priority order.
@MainActor @Test func theLightTakesTheFactsAsTheyCome() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await courier.refresh()
    #expect(courier.light == .red)
    let since = Date.now.addingTimeInterval(-2)
    await transport.push(.link(Link(reached: true)))
    await transport.push(.host(HostPresence(connected: true, since: since)))
    #expect(courier.isConnected && courier.light == .waitingForStatus && courier.host.since == since)
    await transport.push(
        .host(HostPresence(attendance: .init(at: since, agent: "My agent", attended: false, reason: "Every agent is busy (8 of 8).")))
    )
    #expect(courier.light == .yellow(reason: "Every agent is busy (8 of 8).") && courier.host.connected == true)
    await transport.push(.host(HostPresence(attendance: .init(at: since.addingTimeInterval(1), attended: true))))
    #expect(courier.light == .green)
    // The device does not reach the other side: red, whatever the host said last.
    await transport.push(.link(Link(reached: false, since: since)))
    #expect(!courier.isConnected && courier.light == .red)
    await transport.push(.link(Link(reached: true)))
    await transport.push(.host(HostPresence(connected: false, since: since)))
    #expect(courier.light == .orange(since: since))
    // Made while the computer is not connected: the queue says so.
    let id = try #require(courier.send(text: "Later", attachments: []))
    #expect(courier.record.contains(id, in: .madeOffline))
}

/// What could not be written is not said to be kept, so a transport does not acknowledge it, and says it again.
@MainActor @Test func whatCouldNotBeWrittenIsNotKept() async throws {
    let transport = TestTransport()
    let courier = makeCourier(transport)
    await courier.refresh()
    // Where the entries go cannot be a folder.
    try Data().write(to: courier.record.root.appendingPathComponent(Layout.thread))
    let entry = ThreadEntry(id: "20261206T193512Z-a1b2", thread: "20261206T193320Z-9443", kind: .note, text: "Looking")
    #expect(await transport.push(.entries([entry])) == false)
    await transport.sayNextRound(.entries([entry]))
    await courier.refresh()
    #expect(await transport.unsaid == 1)
    try FileManager.default.removeItem(at: courier.record.root.appendingPathComponent(Layout.thread))
    await courier.refresh()
    #expect(await transport.unsaid == 0)
    #expect(await transport.push(.receipts([Receipt(id: entry.thread, state: .received)])))
}

@MainActor @Test func aStepAloneMarksWorkingAndNeverReopensAFinal() async throws {
    let c = makeCourier(nil)
    let id = try #require(c.send(text: "request", attachments: []))
    let step = ThreadEntry(thread: id, kind: .step, text: "checking", about: id)
    #expect(c.take(.entries([step])))
    #expect(c.record.wasReceived(id))
    #expect(c.record.contains(id, in: .working))
    #expect(c.take(.receipts([Receipt(id: id, state: .done)])))
    #expect(c.take(.entries([step])))
    #expect(!c.record.contains(id, in: .working))
}
