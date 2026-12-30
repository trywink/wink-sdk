#if os(iOS)
import SwiftUI

/// The mark of Wink, with how many tasks wait for the agent.
///
/// A tap opens the bar, or the connections when there is nothing to send to. The time of a recording is beside it.
struct CompactMark: View {
    @ObservedObject var model: OverlayModel
    @ObservedObject var state: OverlayState

    var body: some View {
        let sign = sign
        let isOnRight = model.isOnRight
        Button(action: tap) {
            MarkView(side: BarMetrics.markSide, isMirrored: !isOnRight)
                .shadow(color: Theme.ink.opacity(0.3), radius: 8, y: 8)
                .badge(sign, diameter: 20, inset: 6, edge: isOnRight ? .trailing : .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label(for: sign))
        .accessibilityValue(value(for: sign))
        .accessibilityIdentifier("wink.mark")
        .modifier(ConnectionShortcut(model: model))
        .overlay(alignment: isOnRight ? .leading : .trailing) {
            if model.isRecording { recordingPill }
        }
    }

    private func tap() {
        guard !Wink.isPresentingConnections, !model.tapEndsDrag else { return }
        // Asked again: it can have changed since the mark was drawn.
        if #available(iOS 26, *), needsLink { Wink.showConnections() } else { model.toggleOpen() }
    }

    /// The time of the recording, towards the middle of the screen, where it is never cut.
    private var recordingPill: some View {
        let isOnRight = model.isOnRight
        // It hangs from a frame with no width: SwiftUI ignores an alignment guide of something that is inside an `if`.
        return RecordingPill(model: model)
            .fixedSize()
            .frame(width: 0, alignment: isOnRight ? .trailing : .leading)
            .offset(x: isOnRight ? -BarMetrics.labelGap : BarMetrics.labelGap)
            .shownAtRest(model)
    }
}

// MARK: - What it says

extension CompactMark {
    private var sign: Badge.Sign {
        if needsLink { return .needsLink }
        return state.asking.isEmpty ? .count(state.waitingCount) : .asking
    }

    /// This device is not paired, and nothing is going on that the connections would interrupt.
    private var needsLink: Bool {
        guard #available(iOS 26, *) else { return false }
        let voice = model.voice
        let isAtRest = !model.isOpen && model.panel == nil && model.screenRecording.phase == .idle && !voice.hasNote
        guard isAtRest else { return false }

        let courier = Wink.courier
        let isRestoring = courier.link?.reached != true && courier.relay?.restoredTools == true
        return WinkConnectionStatus.needsConnections(Wink.inboxPair, restoringOffline: isRestoring)
    }

    private func label(for sign: Badge.Sign) -> String {
        switch sign {
        case .needsLink: L("Connections")
        case .asking: L("\(Wink.agentName) is asking you")
        case .count: L("Instructions")
        }
    }

    private func value(for sign: Badge.Sign) -> String {
        guard sign != .needsLink else { return state.inboxNotice?.text ?? L("Not paired") }
        let count = state.waitingCount
        return count > 0 ? "\(count)" : ""
    }
}

// MARK: - The way to the connections

/// Opens the connections with a long press or a secondary click on the mark, and from the actions of VoiceOver.
private struct ConnectionShortcut: ViewModifier {
    let model: OverlayModel

    func body(content: Content) -> some View {
        if #available(iOS 26, *) {
            content
                .simultaneousGesture(longPress)
                .gesture(SecondaryClick { open() })
                .accessibilityAction(named: Text(L("Connections"))) { open() }
        } else {
            content
        }
    }

    @available(iOS 26, *)
    private var longPress: some Gesture {
        LongPressGesture(minimumDuration: 0.5, maximumDistance: 5).onEnded { _ in open(haptic: true) }
    }

    @available(iOS 26, *)
    private func open(haptic: Bool = false) {
        let voice = model.voice
        let isAtRest = !model.isOpen && model.panel == nil && model.screenRecording.phase == .idle && !voice.isTakingNote
        guard isAtRest, !model.tapEndsDrag else { return }
        Wink.showConnections(haptic: haptic)
    }
}
#endif
