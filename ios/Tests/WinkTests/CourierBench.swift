import Foundation
import Testing
import WinkProtocol

@testable import Wink

/// A scratch folder of its own for each test, as `Documents/Wink` is in an app.
func scratchFolder() -> URL {
    let url = testFolder.appendingPathComponent("wink-courier-\(UUID().uuidString)", isDirectory: true)
    try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

/// A file with a text, for a task to carry.
func scratchFile(_ name: String, _ text: String) -> URL {
    let url = scratchFolder().appendingPathComponent(name)
    try? Data(text.utf8).write(to: url)
    return url
}

/// A courier with a folder of its own.
@MainActor
func makeCourier(_ transport: TestTransport?) -> Courier {
    let courier = Courier(folder: scratchFolder(), transport: transport)
    courier.stamp = { $0.metadata = ["screen": "Settings"] }
    return courier
}

/// What the courier keeps of an instruction in one of its sections, as text.
@MainActor
func note(of id: String, in section: CourierRecord.Section, _ courier: Courier) -> String? {
    courier.record.data(of: id, in: section).map { String(decoding: $0, as: UTF8.self) }
}

/// What is still kept to go, the oldest first.
@MainActor
func outbox(_ courier: Courier) -> [Instruction] {
    names(in: courier.record.folder(of: .outbox)).sorted().compactMap(courier.record.instruction)
}

/// The names of what a folder has: none when there is no folder.
func names(in folder: URL) -> [String] {
    let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path)
    return names ?? []
}
