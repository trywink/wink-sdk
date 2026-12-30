#if os(iOS)
import UIKit

/// Gives the lines of some Markdown their looks: those of ``TextStyle/message``, and of ``TextStyle/button`` in a title.
struct MarkdownText {
    /// How far in the words of an item are from its marker, and each item from the one that it is under.
    private static let indent: CGFloat = 14
    private static let gap: CGFloat = 8

    let color: UIColor
    let traits: UITraitCollection

    func styled(_ lines: [Markdown.Line]) -> NSAttributedString {
        _ = Fonts.registered
        let text = NSMutableAttributedString()
        for (index, line) in lines.enumerated() {
            if index > 0 { text.append(NSAttributedString(string: "\n", attributes: [.paragraphStyle: paragraph(of: lines[index - 1])])) }
            text.append(styled(line))
        }
        return text
    }

    private func styled(_ line: Markdown.Line) -> NSAttributedString {
        let text = NSMutableAttributedString()
        let base = Self.style(of: line)
        if case .item(let marker, _) = line.kind, !marker.isEmpty { text.append(styled(Markdown.Run(text: marker + "\t"), base)) }
        for run in line.runs { text.append(styled(run, base)) }
        text.addAttribute(.paragraphStyle, value: paragraph(of: line), range: NSRange(location: 0, length: text.length))
        return text
    }

    private func styled(_ run: Markdown.Run, _ base: TextStyle) -> NSAttributedString {
        let font = font(of: run.style, base)
        var attributes: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: color,
            // Centres each line in its height.
            .baselineOffset: (scaled(base.lineHeight, base) - font.lineHeight) / 4,
        ]
        if run.style.isStruck { attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if run.style.isCode { attributes[.backgroundColor] = Theme.uiSurface2 }
        if let address = run.style.link, let url = URL(string: address) { attributes[.link] = url }
        return NSAttributedString(string: run.text, attributes: attributes)
    }

    private static func style(of line: Markdown.Line) -> TextStyle { line.kind == .heading ? .button : .message }

    private func font(of style: Markdown.Style, _ base: TextStyle) -> UIFont {
        let font = uprightFont(of: style, base)
        guard style.isItalic else { return font }
        // The fonts have no italic of their own: their letters lean, as in a browser.
        let leaning = CGAffineTransform(a: 1, b: 0, c: 0.25, d: 1, tx: 0, ty: 0)
        let descriptor = font.fontDescriptor.addingAttributes([.matrix: NSValue(cgAffineTransform: leaning)])
        return UIFont(descriptor: descriptor, size: font.pointSize)
    }

    private func uprightFont(of style: Markdown.Style, _ base: TextStyle) -> UIFont {
        if style.isCode {
            return .monospacedSystemFont(ofSize: scaled(base.size, base) * 0.92, weight: style.isBold ? .semibold : .regular)
        }
        let size = scaled(base.size, base)
        return UIFont(name: style.isBold ? TextStyle.button.font : base.font, size: size) ?? .systemFont(ofSize: size)
    }

    private func scaled(_ value: CGFloat, _ base: TextStyle) -> CGFloat {
        UIFontMetrics(forTextStyle: base.relativeTo).scaledValue(for: value, compatibleWith: traits)
    }

    private func paragraph(of line: Markdown.Line) -> NSParagraphStyle {
        let base = Self.style(of: line)
        let paragraph = NSMutableParagraphStyle()
        paragraph.minimumLineHeight = scaled(base.lineHeight, base)
        paragraph.maximumLineHeight = paragraph.minimumLineHeight
        if line.hasGap { paragraph.paragraphSpacingBefore = Self.gap }
        guard case .item(let marker, let depth) = line.kind else { return paragraph }

        let step = scaled(Self.indent, base)
        let start = CGFloat(depth) * step
        let markerWidth = (marker as NSString).size(withAttributes: [.font: font(of: Markdown.Style(), base)]).width
        let words = start + max(step, markerWidth + 4)
        paragraph.firstLineHeadIndent = marker.isEmpty ? words : start
        paragraph.headIndent = words
        paragraph.tabStops = [NSTextTab(textAlignment: .natural, location: words)]
        return paragraph
    }
}
#endif
