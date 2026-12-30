#if os(iOS)
import SwiftUI

/// How much more can be written: a ring that fills, with a number near the end.
struct CharacterBalance: View {
    static let maxDiameter: CGFloat = 34
    /// With this many left, or fewer, the number shows.
    private static let numberThreshold = 20

    let text: String

    var body: some View {
        let (left, isInBytes) = UserText.balance(text)
        let showsNumber = left <= Self.numberThreshold
        let color = Self.color(left: left)
        let diameter = Self.diameter(left: left)
        ZStack {
            Circle().strokeBorder(Theme.surface2, lineWidth: 2)
            Circle()
                .inset(by: 1)
                .trim(from: 0, to: Self.usedFraction(left: left, isInBytes: isInBytes))
                .stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if showsNumber {
                Text(verbatim: String(left) + (isInBytes ? " B" : ""))
                    .font(.system(.caption2, design: .rounded, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(color)
                    .lineLimit(1)
                    .minimumScaleFactor(0.25)
                    .padding(.horizontal, 4)
            }
        }
        .frame(width: diameter, height: diameter)
        .frame(width: Self.maxDiameter, height: 44)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(isInBytes ? L("Bytes remaining") : L("Characters remaining"))
        .accessibilityValue(String(left))
        .accessibilityIdentifier("wink.characters-remaining")
    }

    private static func color(left: Int) -> Color {
        if left <= 0 { return Theme.danger }
        return left <= numberThreshold ? Theme.warning : Theme.accent
    }

    private static func diameter(left: Int) -> CGFloat {
        if left <= 0 { return maxDiameter }
        return left <= numberThreshold ? 28 : 22
    }

    private static func usedFraction(left: Int, isInBytes: Bool) -> CGFloat {
        let limit = isInBytes ? UserText.byteLimit : UserText.limit
        return CGFloat(min(limit, limit - left)) / CGFloat(limit)
    }
}
#endif
