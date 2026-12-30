#if os(iOS)
import Foundation

/// What can be done with a row of the queue.
extension OverlayModel {
    /// Sends now an instruction that was written without a connection.
    func sendNow(_ item: QueueItem) {
        // A second tap can arrive before SwiftUI removes the previous row.
        guard item.offersSend, Wink.items().contains(where: { $0.id == item.id && $0.offersSend }) else {
            state.reload()
            return
        }
        finishSending()
        Wink.courier.requestDelivery(item.id)
        state.reload()
    }

    /// Sends again what failed.
    func retry(_ item: QueueItem) {
        guard item.offersRetry, !voice.isBusy else { return }
        // What is written for a task goes on with it. A message has nothing written for itself.
        let isTask = conversationID == nil || conversationID == item.id

        let isTooOld = Wink.courier.record.contains(item.id, in: .tooOld)
        if isTooOld {
            Wink.courier.resend(item.id)
        } else {
            guard let newID = Wink.retry(item) else {
                state.reload()
                return
            }
            if isTask, let words = replyTexts.removeValue(forKey: item.id) { replyTexts[newID] = words }
        }
        finishSending()
        state.refresh()
    }

    func cancel(_ item: QueueItem) {
        guard Startup.enabled else { return }
        Wink.courier.cancel(item.instruction)
        state.refresh()
    }
}
#endif
