#if os(iOS)
import SwiftUI

/// What the keys of a computer do, the same as on the web.
extension OverlayModel {
    /// Does what a key is for.
    ///
    /// - Returns: Whether it was for the overlay. Otherwise it is for the app.
    func press(_ key: OverlayKey) -> Bool {
        guard !state.isHidden, !Wink.isAsking else { return false }
        if Wink.isPresentingConnections { return key == .escape && Wink.closeConnections() }
        // A picture covers what is behind it.
        let isViewing = draftPreview != nil || viewedItem != nil
        guard key == .escape || !isViewing else { return false }
        switch key {
        case .escape: return closeFront()
        case .accept: return takeWholeScreen()
        case .send: return sendWritten()
        case .previous: return step(-1)
        case .next: return step(1)
        }
    }

    /// Closes what is in front, one thing at a time.
    private func closeFront() -> Bool {
        if draftPreview != nil || viewedItem != nil {
            draftPreview = nil
            viewedItem = nil
        } else if isCapturing || isChoosingZone {
            cancelZone()
        } else if screenRecording.phase == .starting {
            cancelPreparation()
        } else if panel != nil {
            escape()
        } else if isOpen, !isRecording {
            isOpen = false
        } else {
            return false
        }
        return true
    }

    private func takeWholeScreen() -> Bool {
        guard isCapturing || isChoosingZone else { return false }
        take(marked: .whole)
        return true
    }

    /// Sends what is written in the card or in the conversation, as its button does.
    private func sendWritten() -> Bool {
        if panel == .card {
            submitCard()
            return true
        }
        guard let conversationID else { return false }
        if voice.readyNote == nil { sendReply(in: conversationID) } else { sendReadyNote() }
        return true
    }

    /// Goes to another task.
    ///
    /// With something written, the arrows move in the text.
    private func step(_ step: Int) -> Bool {
        guard let conversationID, replyTexts[conversationID, default: ""].isEmpty else { return false }
        steps.send(step)
        return true
    }
}

/// A key that the overlay knows.
enum OverlayKey {
    case escape
    /// Return or the space bar, for the main button of a question.
    case accept
    /// Return with ⌘.
    case send
    case previous, next
}
#endif
