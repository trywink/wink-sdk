#if os(iOS)
import SwiftUI

/// How loud the voice is in a note that is being recorded, in as many bars as fit.
///
/// The last one is what is heard now.
struct Waveform: View {
    private static let minimumBarCount = 6

    /// How loud each moment was, from 0 to 1.
    let levels: [CGFloat]
    let height: CGFloat
    /// How wide each bar is, and the room between two.
    let barWidth: CGFloat

    var body: some View {
        GeometryReader { geometry in
            let fittingCount = Int((geometry.size.width + barWidth) / (2 * barWidth))
            bars(max(Self.minimumBarCount, fittingCount))
                .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .frame(height: height)
    }

    private func bars(_ count: Int) -> some View {
        let heardLevels = Array(levels.suffix(count))
        return HStack(spacing: barWidth) {
            ForEach(0..<count, id: \.self) { index in
                let isHeard = index < heardLevels.count
                let level = isHeard ? min(1, max(0, heardLevels[index])) : 0
                RoundedRectangle(cornerRadius: barWidth / 2)
                    .fill(isHeard ? Theme.accent : Theme.surface2)
                    .frame(width: barWidth, height: 2 * barWidth + (height - 2 * barWidth) * level)
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}
#endif
