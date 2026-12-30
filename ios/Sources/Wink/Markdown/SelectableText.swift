#if os(iOS)
import SwiftUI
import UIKit

/// What the agent says, any part of which can be selected and whose links open.
///
/// SwiftUI's `Text` can only be copied whole.
struct SelectableText: UIViewRepresentable {
    let lines: [Markdown.Line]
    var color = Theme.uiText
    /// Called when it is swiped to a side, with the direction.
    var onSwipe: ((UISwipeGestureRecognizer.Direction) -> Void)?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func makeCoordinator() -> SwipeTarget { SwipeTarget() }

    func makeUIView(context: Context) -> UITextView {
        _ = Fonts.registered
        let view = UITextView()
        view.isEditable = false
        view.isSelectable = true
        // It is as tall as its text, in a conversation that scrolls. This leaves the swipes to the sides free too.
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.linkTextAttributes = [.foregroundColor: Theme.uiAccentText, .underlineStyle: NSUnderlineStyle.single.rawValue]
        view.tintColor = Theme.uiAccent
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        for direction in [UISwipeGestureRecognizer.Direction.left, .right] {
            let swipe = UISwipeGestureRecognizer(target: context.coordinator, action: #selector(SwipeTarget.didSwipe(_:)))
            swipe.direction = direction
            view.addGestureRecognizer(swipe)
        }
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.onSwipe = onSwipe
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(dynamicTypeSize))
        let styledText = MarkdownText(color: color, traits: traits).styled(lines)
        // To set the same text again would lose what is selected.
        guard view.attributedText?.isEqual(to: styledText) != true else { return }
        view.attributedText = styledText
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        let width = proposal.width ?? 320
        let fittingSize = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: min(width, fittingSize.width.rounded(.up)), height: fittingSize.height)
    }

    /// Passes the swipes on, since a gesture of UIKit needs an object.
    final class SwipeTarget: NSObject {
        var onSwipe: ((UISwipeGestureRecognizer.Direction) -> Void)?

        @MainActor @objc func didSwipe(_ swipe: UISwipeGestureRecognizer) {
            onSwipe?(swipe.direction)
        }
    }
}
#endif
