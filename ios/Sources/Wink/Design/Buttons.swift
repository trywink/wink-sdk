#if os(iOS)
import SwiftUI

/// A small round button of a panel.
struct RoundButton<Face: View>: View {
    private static var side: CGFloat { 36 }

    let identifier: String
    let label: String
    @ViewBuilder let face: () -> Face
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            face()
                .frame(width: Self.side, height: Self.side)
                .background(Theme.surface, in: Circle())
                .touchArea(CGSize(width: Self.side, height: Self.side))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

/// The ✕ of a panel.
struct CloseButton: View {
    /// `wink.` and its name in `ui/options.json`.
    let identifier: String
    let action: () -> Void

    var body: some View {
        RoundButton(identifier: identifier, label: L("Close"), face: { Icon(name: "close", size: 20) }, action: action)
    }
}

/// How the main button of a panel looks.
struct PinkPill: View {
    let icon: String?
    let title: String
    var isEnabled = true

    var body: some View {
        let foreground = isEnabled ? Theme.onAccent : Theme.text2
        HStack(spacing: 6) {
            if let icon { Icon(name: icon, size: 18, color: foreground, stroke: 2.2) }
            Text(title).typeset(.buttonSm).lineLimit(1)
        }
        .foregroundStyle(foreground)
        .padding(.leading, icon == nil ? 14 : 10)
        .padding(.trailing, 14)
        .frame(height: 36)
        .background(isEnabled ? Theme.accent : Theme.surface2, in: Capsule())
        .touchArea(CGSize(width: 44, height: 36))
    }
}

/// How a button that is only its text looks.
struct TextButton: View {
    let title: String

    var body: some View {
        Text(title)
            .typeset(.button)
            .lineLimit(1)
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 16)
            .frame(height: 44)
            .contentShape(Rectangle())
    }
}

/// How a button of the queue looks.
struct SmallButton: View {
    enum Kind {
        case pink, outline, plain
    }

    var icon: String?
    let title: String
    let kind: Kind

    var body: some View {
        let foreground = kind == .pink ? Theme.onAccent : Theme.text
        HStack(spacing: 6) {
            if let icon { Icon(name: icon, size: 18, color: foreground, stroke: 2.2) }
            Text(title).typeset(.buttonSm).lineLimit(1)
        }
        .foregroundStyle(foreground)
        .padding(.horizontal, 14)
        .frame(height: 36)
        .background {
            switch kind {
            case .pink: Capsule().fill(Theme.accent)
            case .outline: Capsule().strokeBorder(Theme.outline, lineWidth: 1)
            case .plain: Capsule().fill(Theme.surface2)
            }
        }
        .fixedSize()
        .touchArea(CGSize(width: 44, height: 36))
    }
}
#endif
