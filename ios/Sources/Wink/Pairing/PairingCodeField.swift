#if os(iOS)
import SwiftUI

/// Where the six digits are written: a box for each, over a text field that cannot be seen.
@available(iOS 26, *)
struct PairingCodeField: View {
    @Binding var digits: String
    @FocusState private var isFocused: Bool
    @State private var isInvalid = false
    /// What the text field holds: the digits, once what was typed or pasted is taken.
    @State private var typed = ""
    /// Until when a digit alone is the rest of a longer number, typed whole.
    @State private var leftoverDeadline: ContinuousClock.Instant?
    @State private var boxHeight: CGFloat = 49
    @State private var selection: TextSelection?

    var body: some View {
        VStack(alignment: .leading) {
            field.overlay { boxes }
            if isInvalid {
                Text(L("Enter exactly six digits."))
                    .font(.footnote)
                    .foregroundStyle(.red)
            }
        }
    }

    private var field: some View {
        TextField(L("Six-digit pairing code"), text: $typed, selection: $selection, prompt: Text(""))
            .onChange(of: typed) { _, text in take(text) }
            .onChange(of: digits) { showDigits() }
            .keyboardType(.numberPad)
            .textContentType(.oneTimeCode)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .focused($isFocused)
            .onAppear {
                typed = digits
                isFocused = true
            }
            .foregroundStyle(.clear)
            .tint(.clear)
            .privacySensitive()
            .frame(height: boxHeight)
            .onGeometryChange(for: CGFloat.self) { geometry in
                min(49, max(38, (geometry.size.width - 40) / 6))
            } action: {
                boxHeight = $0
            }
            .environment(\.layoutDirection, .leftToRight)
            // An empty prompt leaves the title out of what VoiceOver reads.
            .accessibilityLabel(L("Six-digit pairing code"))
            .accessibilityIdentifier("wink.pairing-code")
    }
}

// MARK: - The boxes

@available(iOS 26, *)
extension PairingCodeField {
    /// The box where the cursor is.
    private var activeIndex: Int {
        let last = PairingCode.length - 1
        guard let selection, case .selection(let range) = selection.indices, range.lowerBound <= digits.endIndex,
            let cursor = range.lowerBound.samePosition(in: digits)
        else { return min(last, digits.count) }
        return min(last, digits.distance(from: digits.startIndex, to: cursor))
    }

    private var boxes: some View {
        HStack(spacing: 5) {
            ForEach(0..<PairingCode.length, id: \.self) { index in
                if index == PairingCode.length / 2 {
                    Text(verbatim: "•")
                        .font(.body)
                        .foregroundStyle(.secondary)
                        .frame(width: 10)
                        .accessibilityHidden(true)
                }
                box(at: index)
            }
        }
        .environment(\.layoutDirection, .leftToRight)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .privacySensitive()
    }

    private func box(at index: Int) -> some View {
        let isActive = isFocused && index == activeIndex
        return Text(verbatim: String(digits.dropFirst(index).prefix(1)))
            .font(.title2.monospacedDigit().weight(.medium))
            .foregroundStyle(Theme.text)
            .minimumScaleFactor(0.6)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.surface, in: .rect(cornerRadius: 10))
            .overlay {
                RoundedRectangle(cornerRadius: 10)
                    .strokeBorder(isActive ? Theme.accent : Theme.text2.opacity(0.76), lineWidth: isActive ? 2 : 1)
            }
    }
}

// MARK: - What is typed

@available(iOS 26, *)
extension PairingCodeField {
    /// Takes what was typed.
    ///
    /// What cannot be a code leaves the field empty, ready for the good one.
    private func take(_ text: String) {
        guard text != digits else { return }
        let newDigits = PairingCode.edit(text)
        if newDigits?.count == 1, let leftoverDeadline, .now < leftoverDeadline { return showDigits() }

        isInvalid = newDigits == nil
        let isTooLong = isInvalid && digits.count == PairingCode.length
        leftoverDeadline = isTooLong ? .now + PairingCode.pause : nil
        digits = newDigits ?? ""
        showDigits()
    }

    /// Writes the digits in the text field, on the next turn: one that is changed at once keeps the text that it had.
    private func showDigits() {
        guard typed != digits else { return }
        Task { @MainActor in typed = digits }
    }
}
#endif
