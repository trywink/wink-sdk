#if os(iOS)
import Foundation
import WinkProtocol

/// A card that is off the screen, with everything that it had.
///
/// It waits for a capture or a recording to come back with it, or for «Chat» to open it again.
struct SavedCard {
    var text: String
    var editedItem: QueueItem?
    var answeredItem: QueueItem?
    var conversationID: String?
    var media = CardMedia()
    /// Its voice note.
    var note: URL?

    /// Combine a capture made during a recording with the draft that was waiting for it.
    func including(_ previous: SavedCard?) -> SavedCard {
        guard let previous else { return self }
        var result = self
        if text.isEmpty { result.text = previous.text }
        result.note = note ?? previous.note
        result.media = previous.media
        for file in media.files {
            result.media.add(file, details: media.details, drawing: media.drawingID)
        }
        return result
    }
}

/// The recording, if any, always comes first, so that its view and duration stay together.
struct CardMedia {
    var files: [URL] = []
    var details: AttachmentDetails?
    /// Reopening the same draft must not take another picture of unmodified strokes.
    var drawingID: UUID?

    mutating func add(_ file: URL, details: AttachmentDetails?, drawing: UUID?) {
        guard !files.contains(file) else { return }
        if files.isEmpty || file.isMovie {
            files.insert(file, at: 0)
            self.details = details
        } else {
            files.append(file)
        }
        drawingID = drawing
    }
}

/// What the agent is told of a capture or a recording.
struct AttachmentDetails {
    /// Only for a recording.
    var recording: Instruction.Recording?
    /// The screen that was captured or recorded.
    var view: Instruction.View
}
#endif
