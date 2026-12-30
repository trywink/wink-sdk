#if os(iOS)
import SwiftUI

/// What a row ends with: what is going on, or what can be done about it.
extension QueueRow {
    @ViewBuilder var trailing: some View {
        if current.notice?.offersUpgrade == true {
            if let page = Wink.plansPage { upgradeLink(to: page) }
        } else if question != nil {
            EmptyView()
        } else if let pending {
            if pending.isToSend, Wink.isOffline {
                OfflineButton(isCompact: true)
            } else {
                progress(of: pending)
            }
        } else {
            stageTrailing
        }
    }

    @ViewBuilder private var stageTrailing: some View {
        switch item.stage {
        case .toSend where item.activity != nil:
            Spinner()
        case .toSend where item.notice == nil:
            sendButton
        case .received, .working:
            progress(of: item)
        case .done where item.reply != nil:
            viewButton
        case .failed, .discarded:
            if item.offersDiscard {
                DiscardRejectedButton(item: item)
            } else if item.offersRetry {
                RetryButton(model: model, state: model.state, item: item, identifier: "wink.retry")
            }
        case .toSend, .done, .withdrawn:
            EmptyView()
        }
    }

    @ViewBuilder private func progress(of item: QueueItem) -> some View {
        if waitsForAgent(item) { Lamp(light: light) } else { Spinner() }
    }

    private func upgradeLink(to page: URL) -> some View {
        SwiftUI.Link(destination: page) {
            Text(L("Upgrade"))
                .typeset(.buttonSm)
                .foregroundStyle(Theme.accentText)
                .fixedSize()
                .frame(minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("wink.upgrade")
    }

    @ViewBuilder private var sendButton: some View {
        if Wink.isOffline {
            OfflineButton(isCompact: true)
        } else {
            Button {
                Wink.performIfConnected { model.sendNow(item) }
            } label: {
                SmallButton(title: L("Send"), kind: .pink)
            }
            .buttonStyle(.plain)
            .disabled(!Wink.canSend)
            .accessibilityIdentifier("wink.send-now")
        }
    }

    private var viewButton: some View {
        Button {
            model.openConversation(item.id)
        } label: {
            Text(L("View"))
                .typeset(.buttonSm)
                .foregroundStyle(Theme.accentText)
                .fixedSize()
                .touchArea(CGSize(width: 28, height: 20))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("wink.view-reply")
    }
}

/// The light of the channel, for a task that no agent has taken.
private struct Lamp: View {
    let light: ChannelLight

    var body: some View {
        Circle()
            .fill(light.color)
            .frame(width: 10, height: 10)
            .padding(.horizontal, 4)
            .accessibilityLabel(light == .waitingForStatus ? L("Waiting for agent status") : light.words)
    }
}
#endif
