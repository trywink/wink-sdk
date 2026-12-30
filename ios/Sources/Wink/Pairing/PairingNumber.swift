#if os(iOS)
import SwiftUI

/// The number that both screens show, and what the user says of it.
///
/// It stays until the device is linked, as the computer may still be asking about it.
@available(iOS 26, *)
struct PairingNumber: View {
    let number: String
    /// Whether the user has not said yet that the numbers are the same.
    let isAsking: Bool
    let isCommitting: Bool
    let refuse: () -> Void
    let agree: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Text(L("Do you see this number on your computer?"))
                .font(.headline)
                .fixedSize(horizontal: false, vertical: true)
            Text(verbatim: number)
                .font(.largeTitle.monospacedDigit().weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .fixedSize(horizontal: false, vertical: true)
                .environment(\.layoutDirection, .leftToRight)
                .accessibilityIdentifier("wink.pairing-number")
            if isAsking {
                Text(L("Confirm on both. If it is different, cancel."))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                progress
            }
            if !isCommitting { buttons }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(Theme.text)
        .frame(maxWidth: .infinity)
    }

    private var progress: some View {
        HStack {
            ProgressView()
                .controlSize(.small)
                .accessibilityHidden(true)
            Text(isCommitting ? L("Sending…") : L("Waiting for the other device…"))
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// One beside the other, or one above the other when the text is large.
    private var buttons: some View {
        ViewThatFits(in: .horizontal) {
            HStack {
                cancelButton
                matchButton
            }
            VStack {
                cancelButton
                matchButton
            }
        }
        .controlSize(.large)
    }

    private var cancelButton: some View {
        Button(action: refuse) {
            label(L("Cancel"), color: Theme.text)
        }
        .buttonStyle(.bordered)
        .tint(Theme.text2)
        .accessibilityIdentifier("wink.pairing-differs")
    }

    /// It keeps its place once it is pressed, so that a second tap does not land on «Cancel».
    ///
    /// It is dimmed by hand, as the words of a disabled button cannot be read. VoiceOver says that it is disabled.
    private var matchButton: some View {
        Button(action: agree) {
            label(L("They match"), color: isAsking ? Theme.onAccent : Theme.text)
        }
        .buttonStyle(.borderedProminent)
        .tint(Theme.accent.opacity(isAsking ? 1 : 0.45))
        .allowsHitTesting(isAsking)
        .accessibilityRepresentation { Button(L("They match"), action: agree).disabled(!isAsking) }
        .accessibilityIdentifier("wink.pairing-matches")
    }

    private func label(_ title: String, color: Color) -> some View {
        Text(title)
            .foregroundStyle(color)
            .lineLimit(1)
            .fixedSize()
            .frame(maxWidth: .infinity)
    }
}
#endif
