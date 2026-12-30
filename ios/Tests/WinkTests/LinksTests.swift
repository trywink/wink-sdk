import Foundation
import Testing

@testable import Wink

private struct Table: Decodable {
    struct Case: Decodable {
        let text: String
        let links: [String]
    }
    let cases: [Case]
}

/// ui/links.json, the table the web SDK's tests read too.
private func cases() throws -> [Table.Case] {
    let file = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .appendingPathComponent("ui/links.json")
    return try JSONDecoder().decode(Table.self, from: Data(contentsOf: file)).cases
}

@Test func anAnswerOpensItsHttpAndHttpsAddressesOnly() throws {
    for item in try cases() {
        let found = Links.found(in: item.text)
        #expect(found.map { (item.text as NSString).substring(with: $0.range) } == item.links, "\(item.text.prefix(80))")
        #expect(found.allSatisfy { ["http", "https"].contains($0.url.scheme?.lowercased()) })
    }
}

#if os(iOS)
import SwiftUI
import UIKit

@MainActor @Test func theAnswerOnScreenHasThoseLinksAndNoOthersAndCanBeCopied() throws {
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
    defer { window.isHidden = true }
    for item in try cases() {
        let host = UIHostingController(rootView: SelectableText(lines: Markdown.lines(of: item.text)))
        window.rootViewController = host
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        let view = try #require(textView(in: window))
        var links: [String] = []
        view.attributedText.enumerateAttribute(.link, in: NSRange(location: 0, length: view.attributedText.length)) { value, range, _ in
            if value != nil { links.append((view.text as NSString).substring(with: range)) }
        }
        #expect(links == item.links, "\(item.text.prefix(80))")
        #expect(view.dataDetectorTypes.isEmpty, "the system adds none of its own")
        #expect(view.isSelectable && !view.isEditable)
        view.selectAll(nil)
        #expect(view.selectedTextRange.flatMap(view.text(in:)) == item.text)
        #expect(view.canPerformAction(#selector(UIResponderStandardEditActions.copy(_:)), withSender: nil))
        // Drawn again with the same text, what the person had selected stays selected.
        host.rootView = SelectableText(lines: Markdown.lines(of: item.text), onSwipe: { _ in })
        window.layoutIfNeeded()
        #expect(view.window != nil && view.selectedTextRange.flatMap(view.text(in:)) == item.text)
    }
}

@MainActor func textView(in view: UIView) -> UITextView? {
    (view as? UITextView) ?? view.subviews.lazy.compactMap { textView(in: $0) }.first
}
#endif
