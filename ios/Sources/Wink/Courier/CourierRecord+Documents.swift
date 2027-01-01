import Darwin
import Foundation
import WinkProtocol

// MARK: - Documents

extension CourierRecord {
    /// The document of an instruction: its bytes, and what they say.
    struct Document {
        let bytes: Data
        let instruction: Instruction

        /// Reads a document, or fails when the bytes are not one.
        init?(_ bytes: Data?) {
            guard let bytes, let instruction = try? WinkProtocol.decoder().decode(Instruction.self, from: bytes) else { return nil }
            self.bytes = bytes
            self.instruction = instruction
        }
    }

    /// Returns the document that a section keeps of an instruction.
    func document(of id: String, in section: Section) -> Document? {
        Document(data(of: id, in: section))
    }

    /// Returns the document of an instruction in the outbox, as it now stands.
    func document(of id: String) -> Document? {
        Document(manifestData(of: id))
    }

    /// Returns an instruction of the outbox, as it now stands.
    func instruction(_ id: String) -> Instruction? {
        document(of: id)?.instruction
    }
}

// MARK: - The outbox

extension CourierRecord {
    /// Returns the folder of an instruction in the outbox.
    func box(of id: String) -> URL {
        folder(of: .outbox).appendingPathComponent(id, isDirectory: true)
    }

    /// Returns where the document of an instruction is in the outbox.
    ///
    /// A folder without it is incomplete, and nobody takes it.
    func manifest(of id: String) -> URL {
        box(of: id).appendingPathComponent(Layout.manifest)
    }

    /// Whether the outbox has an instruction, whole.
    func hasManifest(_ id: String) -> Bool {
        FileManager.default.fileExists(atPath: manifest(of: id).path)
    }

    /// Returns the bytes of the document of an instruction in the outbox.
    func manifestData(of id: String) -> Data? {
        // Pin the outbox entry before opening its manifest.
        let directory = open(box(of: id).path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        guard directory >= 0 else { return nil }
        defer { close(directory) }
        let descriptor = openat(directory, Layout.manifest, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard descriptor >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        return try? file.readToEnd()
    }

    /// Writes the document of an instruction in the outbox, whole or not at all.
    ///
    /// - Returns: Whether it was written.
    @discardableResult
    func writeManifest(_ data: Data, of id: String) -> Bool {
        let written: Void? = try? data.write(to: manifest(of: id), options: .winkAtomic)
        return written != nil
    }

    /// Returns the names of the files that are in the folder of an instruction, besides its document.
    func fileNames(of id: String) -> [String] {
        let names = try? FileManager.default.contentsOfDirectory(atPath: box(of: id).path)
        return (names ?? []).filter { $0 != Layout.manifest }
    }

    /// Returns the files of an instruction that are in the outbox, in the order of its attachments.
    func files(of instruction: Instruction) -> [URL] {
        let box = box(of: instruction.id)
        return (instruction.attachments ?? [])
            .map { box.appendingPathComponent($0.name) }
            .filter { FileManager.default.fileExists(atPath: $0.path) }
    }

    /// Deletes these files of an instruction, or all of them, and leaves its document.
    func removeFiles(of id: String, where isRemoved: (String) -> Bool = { _ in true }) {
        for name in fileNames(of: id) where isRemoved(name) {
            try? FileManager.default.removeItem(at: box(of: id).appendingPathComponent(name))
        }
    }

    /// Deletes the files of an instruction that neither it nor what the other side may have names.
    func removeUnnamedFiles(of id: String) {
        let documents = [document(of: id), document(of: id, in: .sent), document(of: id, in: .handed)]
        let named = documents.compactMap { $0?.instruction.attachments }.joined().map(\.name)
        removeFiles(of: id) { !named.contains($0) }
    }
}

// MARK: - What is known of one

extension CourierRecord {
    /// What the computer last said of itself.
    var presence: Presence? {
        guard let data = try? Data(contentsOf: root.appendingPathComponent(Layout.presence)) else { return nil }
        return try? WinkProtocol.decoder().decode(Presence.self, from: data)
    }

    /// Whether the computer has an instruction.
    func wasReceived(_ id: String) -> Bool {
        contains(id, in: .received)
    }

    /// Whether the other side may have an instruction, answered or not.
    func wasHanded(_ id: String) -> Bool {
        contains(id, inAnyOf: .handed, .sent)
    }

    /// Whether what it carries was refused before the computer had it.
    func wasRejected(_ id: String) -> Bool {
        contains(id, inAnyOf: .rejectedMedia, .rejectedText)
    }

    /// Whether the person withdrew an instruction, answered or not.
    func isWithdrawn(_ id: String) -> Bool {
        contains(id, in: .withdrawn)
    }
}
