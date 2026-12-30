#if os(iOS)
import SwiftUI

extension View {
    /// Raises it over the app, as the panels and the bar are.
    func elevated<S: InsettableShape>(_ shape: S) -> some View {
        modifier(Elevated(shape: shape))
    }

    /// Lets a small control be touched as one of 44 points, without a change in how it looks or in the room that it takes.
    ///
    /// - Parameters:
    ///   - drawn: The size that it is drawn with.
    ///   - minimum: The size that it is touched with, at least.
    /// - Returns: The control, which is to be the label of a button.
    func touchArea(_ drawn: CGSize, minimum: CGFloat = 44) -> some View {
        let horizontal = max(0, minimum - drawn.width) / 2
        let vertical = max(0, minimum - drawn.height) / 2
        return padding(.horizontal, horizontal)
            .padding(.vertical, vertical)
            .contentShape(Rectangle())
            .padding(.horizontal, -horizontal)
            .padding(.vertical, -vertical)
    }
}

/// A background with its shadow, and in light also an edge.
private struct Elevated<S: InsettableShape>: ViewModifier {
    let shape: S
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let isDark = scheme == .dark
        // Only the shape has a shadow, and not what hangs out of it, like the labels of the bar.
        return
            content
            .background {
                shape.fill(Theme.bg)
                    .shadow(color: isDark ? .black.opacity(0.4) : Theme.ink.opacity(0.16), radius: isDark ? 20 : 16, y: isDark ? 16 : 12)
            }
            .overlay { if !isDark { shape.strokeBorder(Theme.border, lineWidth: 1) } }
    }
}
#endif
