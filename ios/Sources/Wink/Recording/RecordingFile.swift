import Foundation

/// The captures and the movies that Wink makes, beside the open card until they are sent.
enum RecordingFile {
    enum Failure: Error {
        /// What was recorded cannot be used.
        case invalidRecording
        case cannotSave
        case cannotCapture
        case tooManyAttachments
        case alreadyHasMovie
        case cannotReplaceGroup
        case drawingInProgress
        case cannotSaveDraft
    }

    private static let moviePrefix = "wink-video-"
    private static let capturePrefix = "wink-capture-"
    /// What a recording has while it is being cut.
    private static let cutPrefix = "wink-trim-"

    static func movie(in folder: URL) -> URL {
        folder.appendingPathComponent(moviePrefix + UUID().uuidString + ".mp4")
    }

    static func capture(in folder: URL) -> URL {
        folder.appendingPathComponent(capturePrefix + UUID().uuidString + ".png")
    }

    /// Returns where to write the cut version of a recording, beside it.
    static func cut(of recording: URL) -> URL {
        recording.deletingLastPathComponent()
            .appendingPathComponent(cutPrefix + UUID().uuidString)
            .appendingPathExtension(recording.pathExtension)
    }
}

// MARK: - Deleting them

/// Only what Wink made is ever deleted, and it is known by its whole name: never an attachment of the queue or a file of the app.
extension RecordingFile {
    static func discardMovie(_ file: URL, in folder: URL) {
        guard file.pathExtension == "mp4" else { return }
        discardDraft(file, in: folder)
    }

    /// Deletes a capture or a movie, if it is directly in the folder of the drafts.
    static func discardDraft(_ file: URL, in folder: URL) {
        guard file.isFileURL, file.deletingLastPathComponent().standardizedFileURL == folder.standardizedFileURL, isDraft(file) else {
            return
        }
        try? FileManager.default.removeItem(at: file)
    }

    /// Deletes the drafts that the open card does not name, and what a cut that was interrupted left.
    ///
    /// It is called only at the start: later, a card in memory may still have one.
    static func clearOrphans(in folder: URL) {
        let fileManager = FileManager.default
        let cardFile = folder.appendingPathComponent(Courier.draftFile)
        var keptNames = Set<String>()
        if fileManager.fileExists(atPath: cardFile.path) {
            // While the device is locked it cannot be read, and nothing is known of what it names.
            guard let data = try? Data(contentsOf: cardFile) else { return }
            let card = try? JSONDecoder().decode(OpenCard.self, from: data)
            if let name = card?.attachment { keptNames.insert(name) }
            keptNames.formUnion(card?.additionalAttachments ?? [])
        }
        let drawings = folder.appendingPathComponent(Courier.drawingsFile)
        if fileManager.fileExists(atPath: drawings.path) {
            guard let data = try? Data(contentsOf: drawings),
                let cards = try? JSONDecoder().decode([OpenCard].self, from: data)
            else { return }
            for card in cards {
                if let name = card.attachment { keptNames.insert(name) }
                keptNames.formUnion(card.additionalAttachments ?? [])
            }
        }
        let names = (try? fileManager.contentsOfDirectory(atPath: folder.path)) ?? []
        for name in names where !keptNames.contains(name) {
            let file = folder.appendingPathComponent(name)
            if isDraft(file) || isOwn(file, prefix: cutPrefix) { try? fileManager.removeItem(at: file) }
        }
    }

    static func isDraft(_ file: URL) -> Bool {
        switch file.pathExtension {
        case "mp4": isOwn(file, prefix: moviePrefix)
        case "png": isOwn(file, prefix: capturePrefix)
        default: false
        }
    }

    /// Whether it is a file, and not a link, with a name that Wink gave it.
    private static func isOwn(_ file: URL, prefix: String) -> Bool {
        let name = file.deletingPathExtension().lastPathComponent
        guard name.hasPrefix(prefix), UUID(uuidString: String(name.dropFirst(prefix.count))) != nil else { return false }
        guard let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]) else { return false }
        return values.isRegularFile == true && values.isSymbolicLink == false
    }

    /// What is read of the open card on disk.
    private struct OpenCard: Decodable {
        /// The name of its capture or its movie.
        let attachment: String?
        let additionalAttachments: [String]?
    }
}
