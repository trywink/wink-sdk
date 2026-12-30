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
    var attachment: URL?
    var attachmentDetails: AttachmentDetails?
    /// Its voice note.
    var note: URL?
}

/// What the agent is told of a capture or a recording.
struct AttachmentDetails {
    /// Only for a recording.
    var recording: Instruction.Recording?
    /// The screen that was captured or recorded.
    var view: Instruction.View
}
#endif
