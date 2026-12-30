#if os(iOS)
import SwiftUI

/// What is left of the week in Wink Cloud.
@available(iOS 26, *)
struct UsageSection: View {
    let usage: WeeklyUsage

    var body: some View {
        let outline = RoundedRectangle(cornerRadius: 28, style: .continuous)
        Section {
            VStack(alignment: .leading, spacing: 14) {
                UsageBar(title: L("Media"), remaining: usage.mediaRemaining, limit: usage.mediaLimit)
                UsageBar(title: L("Text only"), remaining: usage.textRemaining, limit: usage.limit)
                reset
            }
            .padding(.vertical, 7)
            .listRowBackground(
                outline
                    .fill(Color(uiColor: .secondarySystemGroupedBackground))
                    .overlay(outline.strokeBorder(.primary.opacity(0.10), lineWidth: 1))
            )
        } header: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(L("Plan Limits"))
                Spacer(minLength: 0)
                if let page = Wink.plansPage { upgradeLink(to: page) }
            }
            .textCase(nil)
        } footer: {
            Text(L("Shared across all channels and devices."))
        }
    }

    private var reset: some View {
        let locale = Wink.dateLocale()
        let short = usage.resetAt.formatted(Date.FormatStyle().weekday(.abbreviated).hour().minute().locale(locale))
        let full = usage.resetAt.formatted(Date.FormatStyle(date: .complete, time: .shortened).locale(locale))
        return Text(L("Resets \(short)"))
            .font(.footnote)
            .foregroundStyle(.secondary)
            .accessibilityLabel(L("Resets \(full)"))
    }

    private func upgradeLink(to page: URL) -> some View {
        SwiftUI.Link(L("Upgrade"), destination: page)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Theme.accentText)
            .frame(minHeight: 44)
            .padding(.vertical, -9)
            .accessibilityIdentifier("wink.quota.upgrade")
    }
}

/// How much is left of a limit, in words and as a bar.
private struct UsageBar: View {
    private static let color = Color(light: 0x3298F6, dark: 0x49A9FF)

    let title: String
    let remaining: Int
    let limit: Int

    private var amount: String {
        remaining == 1 ? L("1 of \(limit) remaining") : L("\(remaining) of \(limit) remaining")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ViewThatFits(in: .horizontal) {
                HStack {
                    Text(verbatim: title).fixedSize()
                    Spacer(minLength: 8)
                    words.fixedSize()
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title)
                    words
                }
            }
            bar
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: title))
        .accessibilityValue(Text(verbatim: amount))
    }

    private var words: some View {
        Text(verbatim: amount)
            .font(.subheadline.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(.primary.opacity(0.65))
    }

    private var bar: some View {
        let fraction = Double(remaining) / Double(limit)
        return GeometryReader { geometry in
            Capsule()
                .fill(Self.color.opacity(0.16))
                .overlay(alignment: .leading) {
                    Capsule().fill(Self.color).frame(width: geometry.size.width * fraction)
                }
        }
        .frame(height: 8)
    }
}
#endif
