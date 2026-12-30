import Foundation
import Testing

@testable import Wink

/// ui/markdown.json, the table the web SDK's tests read too.
private struct Table: Decodable {
    struct Case: Decodable {
        let text: String
        let lines: [Line]
    }
    struct Line: Decodable, Equatable {
        var kind: String
        var marker: String?
        var depth: Int?
        var gap: Bool?
        /// The words of each run, its styles and its address.
        var runs: [[String]]
    }
    let cases: [Case]
}

extension Table.Line {
    init(_ line: Markdown.Line) {
        kind = "\(line.kind)"
        if case .item(let marker, let depth) = line.kind { (kind, self.marker, self.depth) = ("item", marker, depth) }
        gap = line.hasGap ? true : nil
        runs = line.runs.map { run in
            let style = run.style
            let styles = [(style.isBold, "bold"), (style.isItalic, "italic"), (style.isStruck, "strike"), (style.isCode, "code")]
            return [run.text] + styles.filter(\.0).map(\.1) + [style.link].compactMap(\.self)
        }
    }
}

@Test func theMarkdownOfTheTableIsReadAsItSays() throws {
    let file = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .appendingPathComponent("ui/markdown.json")
    let table = try JSONDecoder().decode(Table.self, from: Data(contentsOf: file))
    #expect(table.cases.count > 10)
    for item in table.cases {
        let read = Markdown.lines(of: item.text).map(Table.Line.init)
        #expect(read.count == item.lines.count, "\(item.text.prefix(80))")
        for (line, expected) in zip(read, item.lines) { #expect(line == expected) }
    }
}

@Test func aRowOfTheInboxHasTheWordsWithoutTheirMarks() {
    #expect(Markdown.firstWords(of: "\n## **What** to do?\nMore") == "What to do?")
    #expect(Markdown.plainWords(of: "Looking at `Card.swift`\n- **one**\n- two") == "Looking at Card.swift one two")
    #expect(Markdown.firstWords(of: "```\n```").isEmpty)
}

/// The longest texts that there can be, of what would be tried again and again.
private let slowTexts: [String] = {
    let spaces = String(repeating: " ", count: 8_000)
    let pieces = ["*a ", "[a](", "**a* ", "`a``", "_a __b ", "| a ", "[", "![", "\\"]
    return pieces.map { String(repeating: $0, count: 16_000 / $0.count) } + [
        "# \(spaces)a\(spaces)\u{2028}b",
        "# a\(String(repeating: " #", count: 8_000)) b",
        "|\n\(spaces)\(spaces)x|",
        String(repeating: "~", count: 16_000) + "`",
        String(repeating: "[", count: 16_000) + "](https://example.com)",
        "https://example.com/" + String(repeating: ")", count: 16_000),
        "https://example.com/" + String(repeating: ").", count: 8_000) + "a",
    ]
}()

@Test(arguments: slowTexts.indices) func noTextTakesLongToRead(index: Int) {
    let time = ContinuousClock().measure { _ = Markdown.lines(of: slowTexts[index]) }
    #expect(time < .seconds(1), "\(slowTexts[index].prefix(20))")
}

#if os(iOS)
import SwiftUI
import UIKit

@MainActor @Test func eachStyleOfTheMarkdownHasItsLooks() throws {
    let lines = Markdown.lines(of: "**bold** *italic* ~~struck~~ `code` [link](https://example.com)\n- item")
    let text = MarkdownText(color: .label, traits: UITraitCollection(preferredContentSizeCategory: .large)).styled(lines)
    func look<Value>(_ words: String, _ key: NSAttributedString.Key) -> Value? {
        text.attribute(key, at: (text.string as NSString).range(of: words).location, effectiveRange: nil) as? Value
    }
    let bold = try #require(look("bold", .font) as UIFont?)
    #expect(bold.fontName == "Inter-SemiBold")
    let italic = try #require(look("italic", .font) as UIFont?)
    #expect(CTFontGetMatrix(italic).c == 0.25 && CTFontGetMatrix(bold).c == 0)
    #expect(look("struck", .strikethroughStyle) == NSUnderlineStyle.single.rawValue)
    #expect((look("code", .font) as UIFont?)?.fontDescriptor.symbolicTraits.contains(.traitMonoSpace) == true)
    #expect(look("link", .link) == URL(string: "https://example.com"))
    let item = try #require(look("item", .paragraphStyle) as NSParagraphStyle?)
    #expect(text.string.hasSuffix("\n•\titem") && item.headIndent == item.tabStops.first?.location && item.headIndent > 0)
}

@MainActor @Test func theWordsFollowTheSizeOfTheText() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
    defer { window.isHidden = true }
    let words = AgentText(text: "One") { _ in }
    let host = UIHostingController(rootView: words.environment(\.dynamicTypeSize, .large))
    window.rootViewController = host
    window.makeKeyAndVisible()
    func size() throws -> CGFloat {
        window.layoutIfNeeded()
        let view = try #require(textView(in: window))
        return try #require(view.attributedText.attribute(.font, at: 0, effectiveRange: nil) as? UIFont).pointSize
    }
    let before = try size()
    host.rootView = words.environment(\.dynamicTypeSize, .xxLarge)
    #expect(try size() > before)
}
#endif
