#if os(iOS)
import SwiftUI

/// The row of Wink Cloud when this device can be paired, with what opens from it.
@available(iOS 26, *)
struct PairingButton<Row: View>: View {
    @ObservedObject var attempt: PairingAttempt
    let cloud: String
    /// What the new pairing replaces, which the user must know before the code goes.
    let warnings: [String]
    let row: Row
    let onPaired: () -> Void

    var body: some View {
        Button {
            guard PairingAttempt.canPair(with: cloud) else { return }
            attempt.isShown = true
        } label: {
            HStack {
                row
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("wink.cloud-pair")
        .accessibilityHint(L("Six-digit pairing code"))
        .popover(isPresented: $attempt.isShown) {
            PairingPanel(attempt: attempt, cloud: cloud, warnings: warnings, onPaired: onPaired)
        }
    }
}

/// Where a device is paired: the code first, and then the number that both show.
@available(iOS 26, *)
private struct PairingPanel: View {
    @ObservedObject var attempt: PairingAttempt
    let cloud: String
    let warnings: [String]
    let onPaired: () -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                header
                if let number = attempt.number {
                    PairingNumber(
                        number: number,
                        isAsking: attempt.isAsking,
                        isCommitting: attempt.isCommitting,
                        refuse: attempt.refuse,
                        agree: attempt.agree
                    )
                } else {
                    code
                }
            }
            .multilineTextAlignment(.center)
            .padding(20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(idealWidth: 350, idealHeight: 320)
        // What is presented takes the direction of the app, not that of the sheet that `Wink.hosting` makes.
        .environment(\.layoutDirection, .leftToRight)
        .presentationCompactAdaptation(horizontal: .popover, vertical: .sheet)
        .interactiveDismissDisabled(attempt.isCommitting || attempt.number != nil)
    }

    private var header: some View {
        HStack {
            Text(attempt.number == nil ? L("Six-digit pairing code") : L("Check the number"))
                .font(.headline)
                .multilineTextAlignment(.leading)
            Spacer(minLength: 4)
            CloseButton(identifier: "wink.close-pairing") {
                if attempt.number == nil { attempt.isShown = false } else { attempt.refuse() }
            }
            .foregroundStyle(Theme.text)
            .disabled(attempt.isCommitting)
        }
    }

    @ViewBuilder private var code: some View {
        PairingCodeField(digits: $attempt.digits)
            .disabled(attempt.isRunning)
            .overlay {
                if attempt.isRunning { ProgressView().accessibilityLabel(L("Checking…")) }
            }
            .onChange(of: attempt.digits) { attempt.startWriting() }
            .task(id: attempt.digits) { await sendWhenWritten() }
        Text(L("On your computer, open Wink, choose the project and click “Add device”."))
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
        ForEach(warnings, id: \.self) { warning in
            Text(verbatim: warning)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let problem = attempt.problem { Text(problem).foregroundStyle(.red) }
    }

    /// Sends the code by itself, but not at once: the number that the computer shows has eight digits, and its first six are no code.
    private func sendWhenWritten() async {
        guard attempt.digits.count == PairingCode.length else { return }
        do { try await Task.sleep(for: PairingCode.pause) } catch { return }
        attempt.start(cloud: cloud, onPaired: onPaired)
    }
}
#endif
