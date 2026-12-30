#if os(iOS)
import SwiftUI

/// A row of the connections: what it is, how it is, and a light.
struct ConnectionRow: View {
    enum Light {
        case good, off, unsure
        /// In place of the light, a broken chain.
        case brokenLink
    }

    let title: String
    let detail: String
    let light: Light

    var body: some View {
        HStack(spacing: 10) {
            Text(title)
            Spacer(minLength: 4)
            if light == .brokenLink { Text(verbatim: "⛓️‍💥").accessibilityHidden(true) }
            Text(detail)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.trailing)
            if let color {
                Circle()
                    .fill(color)
                    .frame(width: 9, height: 9)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var color: Color? {
        switch light {
        case .good: Theme.success
        case .off: Theme.iconMuted
        case .unsure: Theme.warning
        case .brokenLink: nil
        }
    }
}

/// The row of Wink Cloud.
struct CloudRow: View {
    private static let name = "Wink Cloud"

    let state: WinkConnectionStatus.CloudState

    var body: some View {
        switch state {
        case .connecting: connecting
        case .notPaired: row(L("Not paired"), .brokenLink)
        case .revoked: row(L("Revoked"), .off)
        case .differentRelay: row(L("Different address"), .off)
        case .pending: row(L("Pending"), .unsure)
        case .connected: row(L("Connected"), .good)
        case .offline: row(L("Offline"), .off)
        case .outdated: row(L("Update needed"), .off)
        }
    }

    private func row(_ detail: String, _ light: ConnectionRow.Light) -> ConnectionRow {
        ConnectionRow(title: Self.name, detail: detail, light: light)
    }

    private var connecting: some View {
        HStack {
            Text(verbatim: Self.name)
            Spacer(minLength: 4)
            Text(L("Connecting…"))
                .font(.subheadline)
                .foregroundStyle(.secondary)
            ProgressView()
                .controlSize(.small)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The identifier of the channel or of the device, with a button that copies it.
struct IdentifierRow: View {
    enum Kind {
        /// Only its first characters show, in line with the title.
        case channel
        /// It shows whole, under the title.
        case device
    }

    let kind: Kind
    let value: String
    /// The last copy, for the time that the button shows it.
    @State private var copyID: UUID?

    private var title: String {
        switch kind {
        case .channel: L("Channel")
        case .device: L("Device ID")
        }
    }

    private var copyLabel: String {
        switch kind {
        case .channel: L("Copy channel ID")
        case .device: L("Copy device ID")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(title)
                Spacer(minLength: 4)
                if kind == .channel {
                    Text(verbatim: String(value.prefix(8)))
                        .font(.footnote.monospaced())
                        .foregroundStyle(.secondary)
                        .accessibilityLabel(Text(verbatim: value))
                }
                copyButton
            }
            if kind == .device {
                Text(verbatim: value)
                    .textSelection(.enabled)
                    .font(.footnote.monospaced())
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 4)
            }
        }
    }

    private var copyButton: some View {
        let wasCopied = copyID != nil
        return Button {
            UIPasteboard.general.string = value
            copyID = UUID()
            AccessibilityNotification.Announcement(L("Copied")).post()
        } label: {
            Image(systemName: wasCopied ? "checkmark" : "doc.on.doc")
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(wasCopied ? L("Copied") : copyLabel)
        .accessibilityIdentifier(kind == .channel ? "wink.copy-channel" : "wink.copy-device")
        .task(id: copyID) {
            guard copyID != nil else { return }
            do { try await Task.sleep(for: .seconds(1.5)) } catch { return }
            copyID = nil
        }
    }
}
#endif
