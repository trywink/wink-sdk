#if os(iOS)
import SwiftUI
import UIKit

/// The colours of the overlay, as brand/SPECS.md gives them for the light and the dark scheme.
///
/// Those that UIKit draws with too are also a `UIColor`, whose name begins with `ui`.
enum Theme {
    /// The scheme of the overlay: the one of the app's window, whether it is the system's or its own.
    static let style: UIUserInterfaceStyle = .unspecified

    /// The dark of the brand, the same in both schemes.
    static let ink = Color(rgb: 0x16161D)
    /// The pink of the brand, only to fill: the main button, recording, the counters, the dot of the mark and the strokes.
    static let accent = Color(uiColor: uiAccent)
    static let uiAccent = UIColor(rgb: 0xFF3D8B)

    /// The panels and the bar.
    static let bg = Color(light: 0xFFFFFF, dark: 0x16161D)
    /// Fields, groups of buttons, cards and the track of the tabs.
    static let surface = Color(light: 0xF4F1EC, dark: 0x23232B)
    /// Thumbnails, the track of a progress and a button that cannot be used.
    static let surface2 = Color(uiColor: uiSurface2)
    static let uiSurface2 = UIColor(light: 0xE6E0D7, dark: 0x3A3A45)
    /// The edge of the fields, and in light that of the panels.
    static let border = Color(light: 0xE4DFD7, dark: 0x34343F)
    /// The edge of a button on a card, where ``border`` would not be seen in dark.
    static let outline = Color(light: 0xE4DFD7, dark: 0x3A3A45)

    static let text = Color(uiColor: uiText)
    static let uiText = UIColor(light: 0x16161D, dark: 0xFFF6EF)
    /// Labels, titles of sections, and what matters less.
    static let text2 = Color(uiColor: uiText2)
    static let uiText2 = UIColor(light: 0x5C5A57, dark: 0xA7A3AE)
    /// An icon that cannot be used.
    static let iconMuted = Color(light: 0x77736E, dark: 0x8F8B99)
    /// Text and icons on ``accent``.
    static let onAccent = Color(rgb: 0x16161D)
    /// Links and pink text.
    static let accentText = Color(uiColor: uiAccentText)
    static let uiAccentText = UIColor(light: 0xC81E63, dark: 0xFF8FB8)
    /// Notices and errors.
    static let accentSoft = Color(light: 0xFFE0EC, dark: 0x3A1A28)
    /// Text and icons on ``accentSoft``.
    static let onAccentSoft = Color(light: 0x8A1046, dark: 0xFF8FB8)

    static let success = Color(light: 0x16A34A, dark: 0x4ADE80)
    static let warning = Color(light: 0xD97706, dark: 0xFBBF24)
    /// The same as ``warning``, for small text.
    static let warningText = Color(light: 0xA25C0C, dark: 0xFBBF24)
    static let danger = Color(light: 0xDC2626, dark: 0xF87171)
    /// The red behind white text, the same in both schemes.
    static let dangerFill = Color(rgb: 0xDC2626)

    /// A button or a tab that is selected.
    static let selectedBg = Color(light: 0x16161D, dark: 0xFFF6EF)
    static let selectedFg = Color(light: 0xFFF6EF, dark: 0x16161D)
    /// The labels of the bar.
    static let tooltipBg = Color(light: 0x16161D, dark: 0xFFF6EF)
    static let tooltipFg = Color(light: 0xFFF6EF, dark: 0x16161D)
    /// The mark at rest, and the W on it.
    static let markBody = Color(light: 0x16161D, dark: 0xFFF6EF)
    static let markGlyph = Color(light: 0xFFF6EF, dark: 0x16161D)
    /// The lines that stand for a text in a thumbnail.
    static let skeleton = Color(light: 0xD9D3CA, dark: 0x5A5766)
}

// MARK: - Colours from their numbers

extension Color {
    init(rgb: UInt32) {
        self.init(uiColor: UIColor(rgb: rgb))
    }

    /// Creates a colour with a value for each scheme, that of the view where it is drawn.
    init(light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor(light: light, dark: dark))
    }
}

extension UIColor {
    convenience init(light: UInt32, dark: UInt32) {
        self.init { $0.userInterfaceStyle == .dark ? UIColor(rgb: dark) : UIColor(rgb: light) }
    }

    convenience init(rgb: UInt32) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}
#endif
