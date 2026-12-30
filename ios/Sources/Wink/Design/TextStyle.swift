#if os(iOS)
import CoreText
import SwiftUI
import UIKit

/// A step of the type scale, as brand/SPECS.md gives it.
///
/// The sizes grow with Dynamic Type as the style of the system that each one names does. The overlay sets how far.
struct TextStyle: Sendable {
    let font: String
    let size: CGFloat
    let lineHeight: CGFloat
    var tracking: CGFloat = 0
    let relativeTo: UIFont.TextStyle

    /// The title of a panel.
    static let title = TextStyle(font: "SpaceGrotesk-Bold", size: 20, lineHeight: 26, relativeTo: .title3)
    /// What the user writes.
    static let body = TextStyle(font: "Inter-Regular", size: 16, lineHeight: 24, relativeTo: .body)
    /// The title of a card.
    static let itemTitle = TextStyle(font: "Inter-Medium", size: 15, lineHeight: 20, relativeTo: .subheadline)
    /// The buttons that are 44 high.
    static let button = TextStyle(font: "Inter-SemiBold", size: 15, lineHeight: 20, relativeTo: .subheadline)
    /// The buttons that are 36 high, and the links.
    static let buttonSm = TextStyle(font: "Inter-SemiBold", size: 14, lineHeight: 20, relativeTo: .footnote)
    /// The tab that is selected.
    static let tab = buttonSm
    static let tabOff = TextStyle(font: "Inter-Medium", size: 14, lineHeight: 20, relativeTo: .footnote)
    /// The time of a voice note that is being recorded.
    static let voiceTime = TextStyle(font: "SpaceGrotesk-Bold", size: 32, lineHeight: 40, relativeTo: .title1)
    /// The same in a conversation, which has less room.
    static let voiceTimeSmall = TextStyle(font: "SpaceGrotesk-Bold", size: 24, lineHeight: 30, relativeTo: .title2)
    /// The «?» of a task whose agent asks something.
    static let askMark = TextStyle(font: "SpaceGrotesk-Bold", size: 18, lineHeight: 18, relativeTo: .body)
    static let caption = TextStyle(font: "Inter-Regular", size: 13, lineHeight: 18, relativeTo: .footnote)
    /// What was said in a conversation.
    static let message = TextStyle(font: "Inter-Regular", size: 14, lineHeight: 20, relativeTo: .footnote)
    /// What the agent is doing, in a conversation: 2 less at least than what it says.
    static let step = TextStyle(font: "Inter-Regular", size: 12, lineHeight: 16, relativeTo: .footnote)
    /// Some lines of code in it.
    static let code = TextStyle(font: "Menlo-Regular", size: 13, lineHeight: 20, relativeTo: .footnote)
    /// The labels of the bar.
    static let tooltip = TextStyle(font: "Inter-Medium", size: 13, lineHeight: 18, relativeTo: .footnote)
    /// The title of a section, in capitals.
    static let overline = TextStyle(font: "Inter-SemiBold", size: 12, lineHeight: 16, tracking: 0.96, relativeTo: .caption1)
    /// A counter.
    static let badge = TextStyle(font: "Inter-SemiBold", size: 11, lineHeight: 14, relativeTo: .caption2)
}

/// The fonts that come with the SDK, registered once and only for this app.
enum Fonts {
    static let registered: Bool = {
        guard let folder = Bundle.module.url(forResource: "Fonts", withExtension: nil),
            let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        else { return false }
        for font in files where font.pathExtension == "ttf" {
            // It does not matter if the app already had it.
            CTFontManagerRegisterFontsForURL(font as CFURL, .process, nil)
        }
        return true
    }()
}

extension View {
    /// Sets the text in a style of the scale.
    func typeset(_ style: TextStyle) -> some View {
        modifier(Typeset(style: style))
    }
}

private struct Typeset: ViewModifier {
    let style: TextStyle
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    func body(content: Content) -> some View {
        _ = Fonts.registered
        let metrics = UIFontMetrics(forTextStyle: style.relativeTo)
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(dynamicTypeSize))
        let size = metrics.scaledValue(for: style.size, compatibleWith: traits)
        let lineHeight = metrics.scaledValue(for: style.lineHeight, compatibleWith: traits)
        // SwiftUI has no line height: what the font lacks goes between the lines, and half of it above and below.
        let fontLineHeight = UIFont(name: style.font, size: size)?.lineHeight ?? size * 1.21
        let extra = max(0, lineHeight - fontLineHeight)
        return
            content
            .font(.custom(style.font, fixedSize: size))
            .tracking(style.tracking)
            .lineSpacing(extra)
            .padding(.vertical, extra / 2)
    }
}
#endif
