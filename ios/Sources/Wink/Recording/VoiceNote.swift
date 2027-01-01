import Foundation
import WinkProtocol

/// The file of a voice note, in a folder of its own among the temporary ones: so it can have the name it travels with.
enum VoiceNote {
    static let fileName = "voice.m4a"
    private static let folderPrefix = "wink-voice-"

    /// Makes the folder of a new note, and returns where to record it.
    static func makeFile() throws -> URL {
        let name = folderPrefix + UUID().uuidString
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(name, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent(fileName)
    }

    /// Returns the note in a folder that a draft names, if it is still there.
    static func file(inFolder name: String?) -> URL? {
        guard let name, name.hasPrefix(folderPrefix), !name.contains("/") else { return nil }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(name).appendingPathComponent(fileName)
        return FileManager.default.fileExists(atPath: file.path) ? file : nil
    }

    /// Deletes a note and its folder, if it is one that ``makeFile()`` made.
    static func discard(_ file: URL) {
        let folder = file.deletingLastPathComponent()
        let temporaryFolder = FileManager.default.temporaryDirectory.standardizedFileURL
        let name = folder.lastPathComponent
        guard file.isFileURL, file.lastPathComponent == fileName,
            folder.deletingLastPathComponent().standardizedFileURL == temporaryFolder,
            name.hasPrefix(folderPrefix), UUID(uuidString: String(name.dropFirst(folderPrefix.count))) != nil
        else { return }
        try? FileManager.default.removeItem(at: folder)
    }
}

extension Instruction.Attachment {
    /// Use the final extension for both display and replacement of queued media.
    var isVoiceNote: Bool {
        switch (name as NSString).pathExtension.lowercased() {
        case "m4a", "ogg", "wav", "aac": true
        default: false
        }
    }
}
