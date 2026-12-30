#if os(iOS)
import SwiftUI

/// The agent is on it: a pink arc that goes round.
struct Spinner: View {
    private static let secondsPerTurn = 1.0
    @Environment(\.accessibilityReduceMotion) private var reducesMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reducesMotion)) { context in
            let turn = reducesMotion ? 0 : context.date.progress(ofEvery: Self.secondsPerTurn)
            ZStack {
                Circle().stroke(Theme.surface2, lineWidth: 2.5)
                Circle()
                    .trim(from: 0, to: 0.25)
                    .stroke(Theme.accent, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                    .rotationEffect(.degrees(turn * 360 - 90))
            }
        }
        .frame(width: 18, height: 18)
        .accessibilityHidden(true)
    }
}

/// The line under a task in progress.
///
/// It says that the agent is working, not how much is left.
struct Sweep: View {
    private static let secondsPerSweep = 1.8

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30)) { context in
            let progress = context.date.progress(ofEvery: Self.secondsPerSweep)
            GeometryReader { geometry in
                let width = geometry.size.width
                let partWidth = width * 0.45
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 2).fill(Theme.surface2)
                    RoundedRectangle(cornerRadius: 2)
                        .fill(Theme.accent)
                        .frame(width: partWidth)
                        .offset(x: -partWidth + (width + partWidth) * progress)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 2))
        }
        .frame(height: 4)
        .accessibilityHidden(true)
    }
}

extension Date {
    /// Returns how much has passed of a cycle that lasts some seconds, from 0 to 1.
    fileprivate func progress(ofEvery seconds: TimeInterval) -> Double {
        (timeIntervalSinceReferenceDate / seconds).truncatingRemainder(dividingBy: 1)
    }
}
#endif
