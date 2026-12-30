import CryptoKit
import Foundation
import WinkProtocol
import WinkSealed

/// Keeps the record of a channel in its channel: its tasks, drafts and replies never go out through another one, nor show under it.
///
/// The record says whose it is. Paired with another channel, computer or Wink Cloud, what it had is deleted. Whose it is changes last, so
/// when this is cut short it is done again at the next start, before anything is sent or shown.
enum ChannelRecord {
    /// Whose a record is.
    struct Owner: Codable, Equatable {
        /// How many bytes of the hash make the scope.
        private static let scopeByteCount = 16

        /// The Wink Cloud, the channel and the computer's keys, hashed.
        let scope: String
        /// The device's key.
        ///
        /// It leaves the keychain at the next pairing, even if the file of the pairing cannot be read then.
        let kid: String

        init(_ state: RelayState) {
            let bytes = Data(state.origin.utf8) + [0] + state.channel + state.signing + state.receiving
            scope = Data(SHA256.hash(data: bytes).prefix(Self.scopeByteCount)).relayHex
            kid = state.kid
        }
    }

    private static let ownerFile = ".owner"
    private static let pairingFolder = ".relay"

    /// Returns whose the record in a folder is, or nil when this app was never paired.
    ///
    /// What was written before goes to the first channel.
    static func owner(of folder: URL) -> Owner? {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(ownerFile)) else { return nil }
        return try? JSONDecoder().decode(Owner.self, from: data)
    }

    /// Gives the record in a folder to a channel, and deletes what it had of another.
    ///
    /// - Parameters:
    ///   - folder: Where the record is.
    ///   - owner: Whose it will be.
    ///   - voiceNotes: Where voice notes wait to be sent.
    ///   - leaving: Called before the record of another channel is deleted.
    /// - Throws: What kept something from being deleted or written.
    static func settle(
        _ folder: URL,
        for owner: Owner,
        voiceNotes: URL = FileManager.default.temporaryDirectory,
        leaving: () -> Void
    ) throws {
        let previous = self.owner(of: folder)
        guard previous != owner else { return }
        if let previous, previous.scope != owner.scope {
            leaving()
            try deleteRecord(in: folder)
            deleteVoiceNotes(in: voiceNotes)
        }
        try JSONEncoder().encode(owner).write(to: folder.appendingPathComponent(ownerFile), options: .winkAtomic)
    }

    private static func deleteRecord(in folder: URL) throws {
        for name in try FileManager.default.contentsOfDirectory(atPath: folder.path) {
            let file = folder.appendingPathComponent(name)
            if isOfTheRecord(file) { try FileManager.default.removeItem(at: file) }
        }
    }

    private static func deleteVoiceNotes(in folder: URL) {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        for name in names where name.hasPrefix("wink-voice-") {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    /// Whether a file belongs to a channel: the sections of the record, every hidden note but the pairing's, and the files of the drafts.
    ///
    /// The app's configuration and any other file of the app stay. The transport deletes its own journals of any other key.
    private static func isOfTheRecord(_ file: URL) -> Bool {
        let name = file.lastPathComponent
        if name == pairingFolder || name == ownerFile { return false }
        let sections = [Layout.outbox, Layout.received, Layout.working, Layout.done, Layout.failed, Layout.thread]
        return name.hasPrefix(".") || sections.contains(name) || name == Layout.presence || RecordingFile.isDraft(file)
    }
}
