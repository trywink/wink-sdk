#if os(iOS)
import SwiftUI

/// In the place of a button that sends, while nothing can be sent: it opens the connections.
struct OfflineButton: View {
    var isCompact = false

    var body: some View {
        Button {
            if #available(iOS 26, *) { Wink.showConnections() }
        } label: {
            Image(systemName: "exclamationmark.circle")
                .font(.system(size: isCompact ? 22 : 24, weight: .semibold))
                .foregroundStyle(Theme.danger)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Wink · Connections"))
        .accessibilityValue(L("Offline"))
        .accessibilityIdentifier("wink.offline-connections")
    }
}

/// Sends again a task that failed or was given up.
struct RetryButton: View {
    let model: OverlayModel
    /// Observed because it publishes the changes of the connection, and with them the button comes and goes.
    @ObservedObject var state: OverlayState
    let item: QueueItem
    let identifier: String
    /// Something else goes on that has to end first.
    var isBusy = false

    var body: some View {
        if Wink.isOffline {
            OfflineButton(isCompact: true)
        } else {
            Button {
                Wink.performIfConnected { model.retry(item) }
            } label: {
                let isTooOld = Wink.courier.record.contains(item.id, in: .tooOld)
                SmallButton(title: isTooOld ? L("Send again") : L("Retry"), kind: .outline)
            }
            .buttonStyle(.plain)
            .disabled(isBusy || !Wink.canSend)
            .accessibilityIdentifier(identifier)
        }
    }
}

/// «Discard», which asks before it does it.
struct ConfirmDiscardButton: View {
    let identifier: String
    /// What would be discarded.
    let summary: String
    let discard: () -> Void
    @State private var isConfirming = false

    var body: some View {
        Button {
            isConfirming = true
        } label: {
            SmallButton(title: L("Discard"), kind: .outline)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
        .confirmationDialog(L("Discard"), isPresented: $isConfirming, titleVisibility: .visible, presenting: discard) { discard in
            Button(L("Discard"), role: .destructive, action: discard)
            Button(L("Cancel"), role: .cancel) {}
        } message: { _ in
            Text(verbatim: summary)
        }
    }
}

/// Discards an instruction whose files or words were refused.
struct DiscardRejectedButton: View {
    let item: QueueItem

    var body: some View {
        ConfirmDiscardButton(identifier: "wink.discard-media", summary: item.inboxTitle) {
            item.discardRejectedMedia()
        }
        .id(item.id)
    }
}
#endif
