#if os(iOS)
import Foundation
import WinkProtocol

/// The open card, as it stays on this device until it is sent or closed.
///
/// Its properties have the names that are in the file.
struct Draft: Codable {
    var text: String
    /// The name of its capture or recording, which stays in ``Wink/Wink/folder``.
    var attachment: String?
    var recording: Instruction.Recording?
    var view: Instruction.View?
    /// The task whose reply it answers.
    var answering: String?
    /// The name of the folder of its voice note, among the temporary ones.
    var note: String?
    /// Other captures in display order. Absent in older drafts.
    var additionalAttachments: [String]? = nil
    /// Independent local drafts also remember their identity and reply destination.
    var savedID: UUID?
    var conversationID: String?
}

// MARK: - Its file

@MainActor
extension Draft {
    /// Hidden among the instructions, as it is never sent.
    private static var file: URL { Wink.folder.appendingPathComponent(Courier.draftFile) }

    static func load() -> Draft? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Draft.self, from: data)
    }

    static func clear() {
        guard FileManager.default.fileExists(atPath: file.path) else { return }
        try? FileManager.default.removeItem(at: file)
    }

    func save() {
        try? JSONEncoder().encode(self).write(to: Self.file, options: .atomic)
    }

    /// Its capture or recording, if it is still there.
    var attachmentFile: URL? {
        attachment.flatMap(Self.resolve)
    }

    var additionalAttachmentFiles: [URL] {
        var seen = Set([attachment].compactMap { $0 })
        return (additionalAttachments ?? []).compactMap { name in
            guard seen.insert(name).inserted, let file = Self.resolve(name), file.pathExtension == "png" else { return nil }
            return file
        }
    }

    private static func resolve(_ name: String) -> URL? {
        let file = Wink.folder.appendingPathComponent(name)
        guard file.lastPathComponent == name, RecordingFile.isDraft(file) else { return nil }
        return file
    }
}
#endif
