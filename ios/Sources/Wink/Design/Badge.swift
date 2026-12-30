#if os(iOS)
import SwiftUI

/// A pink counter, with a ring of the colour of what it hangs from.
struct Badge: View {
    /// What it says, from what matters most.
    enum Sign: Equatable {
        /// There is no connection: «!».
        case needsLink
        /// The agent asks something: «?».
        case asking
        case count(Int)
    }

    let sign: Sign
    let diameter: CGFloat

    var body: some View {
        if sign != .count(0) {
            Text(verbatim: text)
                .typeset(.badge)
                .monospacedDigit()
                .foregroundStyle(sign == .needsLink ? Color.white : Theme.onAccent)
                .padding(.horizontal, 4)
                .frame(minWidth: diameter, minHeight: diameter, maxHeight: diameter)
                .background(sign == .needsLink ? Theme.dangerFill : Theme.accent, in: Capsule())
                .padding(2)
                .background(Theme.bg, in: Capsule())
                .fixedSize()
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    private var text: String {
        switch sign {
        case .needsLink: "!"
        case .asking: "?"
        case .count(let count): "\(count)"
        }
    }
}

extension View {
    /// Hangs a counter from the top of this view.
    ///
    /// - Parameters:
    ///   - sign: What it says.
    ///   - diameter: Its size, when it has a single figure.
    ///   - inset: How far in from the top and the side its centre is, whatever its width.
    ///   - edge: The side.
    /// - Returns: The view with its counter.
    func badge(_ sign: Badge.Sign, diameter: CGFloat, inset: CGFloat, edge: HorizontalEdge = .trailing) -> some View {
        overlay(alignment: edge == .trailing ? .topTrailing : .topLeading) {
            Badge(sign: sign, diameter: diameter)
                .alignmentGuide(.trailing) { $0.width / 2 + inset }
                .alignmentGuide(.leading) { $0.width / 2 - inset }
                .alignmentGuide(.top) { $0.height / 2 - inset }
        }
    }
}
#endif
