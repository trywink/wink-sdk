#if os(iOS)
import SwiftUI

/// Capturing the screen: what to take of it, and the card that comes back with the picture.
extension OverlayModel {
    /// Opens a draft with the annotated window when the user asks to write.
    func writeAboutDrawing(inConversation id: String?) {
        let draftID = draftID
        pendingCapture = Task {
            let capture = await Wink.capture(.whole, requiresDrawing: true)
            if !Task.isCancelled { pendingCapture = nil }
            guard !Task.isCancelled, self.draftID == draftID, !state.isHidden else {
                releaseDraftFile(capture?.file)
                return
            }
            guard let capture else {
                recordingFailure = .cannotCapture
                return
            }
            if id == nil {
                keptCard = parkedCard
                parkedCard = nil
            }
            stopDrawing()
            compose(capture.file, inConversation: id)
        }
    }

    /// Asks what to capture.
    ///
    /// - Parameter id: The task whose conversation it is made from. Without one, the capture is for a new task.
    func startCapture(inConversation id: String? = nil) {
        let canCapture = screenRecording.phase == .idle || screenRecording.phase == .recording
        guard canCapture, !state.isHidden, !voiceNoteTakesTouch(),
            canUseDrawing(inConversation: id ?? (openCard ?? parkedCard)?.conversationID), canAddFile(inConversation: id)
        else { return }
        pendingCapture?.cancel()
        pendingCapture = nil
        markedZone = nil
        captureConversationID = id
        isCapturing = true
        Wink.endEditing()
    }

    /// Shows again what was open, as it was.
    func cancelCapture() {
        isCapturing = false
        markedZone = nil
    }

    /// Captures what was marked, and opens the card to say what to do with it.
    ///
    /// - Parameter area: What was marked, or nil for a line, which is to be marked again.
    func takeCapture(of area: CaptureArea?) {
        guard isCapturing else { return }
        markedZone = nil
        guard let area else { return }

        let conversationID = captureConversationID
        isCapturing = false
        // Nothing comes back until the picture is taken: neither the mark nor what was open.
        state.isHidingTools = true
        if conversationID == nil {
            keptCard = openCard ?? parkedCard
            parkedCard = nil
        } else {
            keptCard = nil
            closePanel()
        }
        isOpen = false
        pendingCapture = Task { await finishCapture(of: area, for: conversationID) }
    }

    private func finishCapture(of area: CaptureArea, for conversationID: String?) async {
        defer { state.isHidingTools = false }

        // The keyboard and the shade over the screen go first.
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }

        let capture = await Wink.capture(area)
        guard !Task.isCancelled else {
            releaseDraftFile(capture?.file)
            return
        }
        pendingCapture = nil
        if let capture {
            compose(capture.file, details: capture.view.map { AttachmentDetails(view: $0) }, inConversation: conversationID)
        } else if let conversationID {
            openConversation(conversationID)
        } else {
            giveBackCard()
        }
    }
}
#endif
