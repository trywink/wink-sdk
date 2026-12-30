#if os(iOS)
import SwiftUI

/// The way from this device to the agent, in the header of the inbox: what is reached is green.
///
/// A tap opens the connections.
struct QueueConnection: View {
    let light: ChannelLight
    let isCompact: Bool
    /// What is left of the week.
    let quota: WeeklyUsage?
    var lastCheck: InboxNotice? = nil

    var isResting: Bool {
        if case .lastConnection = lastCheck { return true }
        return false
    }

    var body: some View {
        if #available(iOS 26, *) {
            Button {
                Wink.showConnections()
            } label: {
                way
            }
            .buttonStyle(.plain)
            .accessibilityHint(L("Wink · Connections"))
            .accessibilityIdentifier("wink.queue-connection")
        } else {
            way.accessibilityIdentifier("wink.queue-connection")
        }
    }

    /// The light, which is red while this device is not paired.
    private var shownLight: ChannelLight {
        guard let pair = Wink.shownPair, pair != .enrolled else { return light }
        return .red
    }

    /// What VoiceOver reads.
    var spoken: String {
        let path = shownLight.path
        var sentences = [
            "\(L("This device")) ↔ \(L("Wink Cloud")), \(path.relay.label).",
            "\(L("Computer")), \(path.computer.label).",
            "\(L("Agent")), \(path.agent.label).",
        ]
        if isResting, let lastCheck { sentences.insert(lastCheck.text + ".", at: 0) }
        if let quota { sentences.append("\(L("Weekly quota remaining")): \(quota.remainingPercent)") }
        return sentences.joined(separator: " ")
    }
}

// MARK: - How it looks

extension QueueConnection {
    private var way: some View {
        let path = shownLight.path
        let reachesCloud = path.relay == .online
        let reachesComputer = path.computer == .online
        let reachesAgent = path.agent == .ready
        return HStack(spacing: isCompact ? 3 : 4) {
            node("ipad", isActive: reachesCloud)
            QueueLink(isActive: reachesCloud, idleColor: idleColor, isResting: isResting, isCompact: isCompact)
            cloud(isActive: reachesCloud)
            QueueLink(isActive: reachesCloud && reachesComputer, idleColor: idleColor, isResting: isResting, isCompact: isCompact)
            HStack(spacing: 2) {
                node("desktopcomputer", isActive: reachesComputer)
                QueueLink(isActive: reachesAgent, idleColor: idleColor, isGrouped: true)
                node("sparkles", isActive: reachesAgent)
            }
            .padding(.horizontal, 5)
            .padding(.vertical, 4)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: spoken))
    }

    @ViewBuilder private func cloud(isActive: Bool) -> some View {
        if let quota {
            HStack(spacing: 3) {
                node("cloud.fill", isActive: isActive)
                Text(verbatim: quota.remainingPercent)
                    .font(.system(size: isCompact ? 11 : 12, weight: .semibold).monospacedDigit())
                    .foregroundStyle(quota.isLow ? Theme.warningText : Theme.text)
                    .lineLimit(1)
                    .fixedSize()
            }
            .padding(.leading, isCompact ? 3 : 5)
            .padding(.trailing, isCompact ? 5 : 7)
            .padding(.vertical, 4)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12))
        } else {
            node("cloud.fill", isActive: isActive)
        }
    }

    private func node(_ symbol: String, isActive: Bool) -> some View {
        Image(systemName: symbol)
            .font(.system(size: isCompact ? 13 : 16, weight: .medium))
            .foregroundStyle(isActive ? Theme.success : idleNodeColor)
            .frame(width: isCompact ? 16 : 20, height: 20)
    }

    /// Nothing is known while it is checked, so it is not red yet.
    private var idleColor: Color { shownLight == .checking ? Theme.text2 : Theme.danger }

    private var idleNodeColor: Color {
        shownLight == .checking ? Theme.text2 : Color(light: 0x992C46, dark: 0xDB7890)
    }
}

/// What joins two of them: a dot that goes to and fro while there is a connection, or an arrow.
private struct QueueLink: View {
    let isActive: Bool
    let idleColor: Color
    var isResting = false
    /// It is between the computer and its agent.
    var isGrouped = false
    var isCompact = false
    @Environment(\.accessibilityReduceMotion) private var reducesMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var isVoiceOverOn

    var body: some View {
        Group {
            if isActive, !isResting, !isGrouped, !reducesMotion, !isVoiceOverOn {
                QueuePulse(reach: isCompact ? 2 : 4)
            } else {
                Image(systemName: "arrow.left.and.right")
                    .font(.system(size: isGrouped ? 10 : isCompact ? 9 : 11, weight: .regular))
                    .foregroundStyle(isActive ? Theme.success : idleColor)
            }
        }
        .frame(width: isGrouped ? 14 : isCompact ? 9 : 13, height: 20)
        .opacity(isGrouped ? 0.48 : 1)
    }
}

/// A dot that goes to and fro for as long as it is there.
private struct QueuePulse: View {
    let reach: CGFloat
    @State private var isForward = false

    var body: some View {
        Circle()
            .fill(Theme.success)
            .frame(width: 5, height: 5)
            .offset(x: isForward ? reach : -reach)
            .onAppear {
                withAnimation(.easeInOut(duration: 1.35).repeatForever(autoreverses: true)) { isForward = true }
            }
    }
}
#endif
