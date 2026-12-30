#if os(iOS)
import SwiftUI

/// What the agent says, with its Markdown.
///
/// It is read and drawn once for each text: what changes around it, such as a letter in the composer, does not reach it.
struct AgentText: View, Equatable {
    /// Some lines that are drawn together.
    private struct Block: Identifiable {
        enum Kind {
            case words, quote, code, rule

            /// The room that there is always over it and under it.
            var margin: CGFloat {
                switch self {
                case .words, .quote: 0
                case .code: 4
                case .rule: 8
                }
            }
        }

        let id: Int
        let kind: Kind
        var lines: [Markdown.Line]

        var top: CGFloat { max(kind.margin, lines.first?.hasGap == true ? 8 : 0) }
    }

    let text: String
    /// Goes to the next task or to the last, after a swipe to a side.
    let go: (Int) -> Void

    nonisolated static func == (one: Self, other: Self) -> Bool { one.text == other.text }

    var body: some View {
        let blocks = Self.blocks(of: Markdown.lines(of: text))
        VStack(alignment: .leading, spacing: 0) {
            ForEach(blocks) { block in
                content(of: block).padding(.top, block.id > 0 ? max(blocks[block.id - 1].kind.margin, block.top) : 0)
            }
        }
        // As tall as its words whatever the room is, so they are measured once for each width.
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private func content(of block: Block) -> some View {
        switch block.kind {
        case .words: words(block.lines)
        case .quote:
            words(block.lines, color: Theme.uiText2)
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Theme.border.frame(width: 2) }
        case .code:
            Text(block.lines.map { $0.runs.first?.text ?? "" }.joined(separator: "\n"))
                .typeset(.code)
                .foregroundStyle(Theme.text)
                .textSelection(.enabled)
                .padding(.vertical, 8)
                .padding(.horizontal, 10)
                .background(Theme.surface2, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        case .rule: Theme.border.frame(height: 1)
        }
    }

    private func words(_ lines: [Markdown.Line], color: UIColor = Theme.uiText) -> some View {
        SelectableText(lines: lines, color: color) { go($0 == .left ? 1 : -1) }
    }

    private static func blocks(of lines: [Markdown.Line]) -> [Block] {
        var blocks: [Block] = []
        for line in lines {
            let kind: Block.Kind =
                switch line.kind {
                case .quote: .quote
                case .code: .code
                case .rule: .rule
                case .text, .heading, .row, .item: .words
                }
            // Two blocks of code with a blank line between them are two.
            let goesOn = blocks.last?.kind == kind && kind != .rule && !(kind == .code && line.hasGap)
            if goesOn {
                blocks[blocks.count - 1].lines.append(line)
            } else {
                blocks.append(Block(id: blocks.count, kind: kind, lines: [line]))
            }
        }
        return blocks
    }
}
#endif
