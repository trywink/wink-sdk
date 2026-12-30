import Foundation

/// Reads the Markdown of what the agent says, line by line: each line of the text is one of what is drawn.
///
/// HTML is text, and a picture is only a link. What it does not know stays as it was written. `ui/markdown.json` has the cases, for
/// every SDK.
enum Markdown {
    /// A line of the text, or a part of it, letter by letter as the SDK of the web sees it.
    typealias Words = Substring.UnicodeScalarView

    struct Line: Equatable {
        var kind: Kind
        var runs: [Run]
        /// Whether there is some room over it.
        var hasGap = false
    }

    enum Kind: Equatable {
        case text, heading, quote, code, rule
        /// A row of a table.
        case row
        /// The marker is empty in a line that goes on with the item before it.
        case item(marker: String, depth: Int)
    }

    /// Some words that look the same.
    struct Run: Equatable {
        var text: String
        var style = Style()
    }

    struct Style: Equatable {
        var isBold = false
        var isItalic = false
        var isStruck = false
        var isCode = false
        /// The address that the words open, of http or https.
        var link: String?
    }

    static func lines(of text: String) -> [Line] {
        var reader = MarkdownReader()
        let written = text.replacing("\r\n", with: "\n").replacing("\r", with: "\n").unicodeScalars
            .split(separator: "\n", omittingEmptySubsequences: false)
        for (index, line) in written.enumerated() {
            reader.read(line, next: index + 1 < written.count ? written[index + 1] : Words())
        }
        return reader.lines
    }

    /// Returns the words of a text without its marks, in one line.
    static func plainWords(of text: String) -> String {
        lines(of: text).map(\.words).filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// Returns the words of the first line that has some.
    static func firstWords(of text: String) -> String {
        lines(of: text).lazy.map(\.words).first { !$0.isEmpty } ?? ""
    }
}

extension Markdown.Line {
    fileprivate var words: String { runs.map(\.text).joined() }
}

/// What was read so far of a text, and what the next line depends on.
private struct MarkdownReader {
    typealias Words = Markdown.Words

    /// The marks around some lines of code.
    private struct Fence {
        let mark: Words
        let indent: Int
        /// What is after the mark, such as the name of the language.
        let rest: Words
    }

    private static let deepest = 3

    private(set) var lines: [Markdown.Line] = []
    private var hasGap = false
    private var fence: Fence?
    private var isInTable = false
    /// How far in is each item that the next one may be under.
    private var indents: [Int] = []

    mutating func read(_ line: Words, next: Words) {
        let found = Self.fence(in: line)
        if let fence {
            if let found, found.mark.starts(with: fence.mark), found.rest.allSatisfy(\.isSpace) {
                self.fence = nil
            } else {
                add(code(line, indent: fence.indent))
            }
        } else if let found {
            fence = found
        } else if line.allSatisfy(\.isSpace) {
            hasGap = !lines.isEmpty
            isInTable = false
        } else if !readRow(line, next: next) {
            add(block(line))
        }
    }

    private mutating func add(_ line: Markdown.Line) {
        var line = line
        line.hasGap = hasGap || (line.kind == .heading && !lines.isEmpty)
        lines.append(line)
        hasGap = false
    }
}

// MARK: - Code

extension MarkdownReader {
    private static func fence(in line: Words) -> Fence? {
        let content = line.drop(while: \.isSpace)
        guard let letter = content.first, letter == "`" || letter == "~" else { return nil }
        let mark = content.prefix { $0 == letter }
        let rest = content.dropFirst(mark.count)
        guard mark.count >= 3, !rest.contains("`") else { return nil }
        return Fence(mark: mark, indent: line.count - content.count, rest: rest)
    }

    private func code(_ line: Words, indent: Int) -> Markdown.Line {
        let text = line.dropFirst(min(indent, line.prefix(while: \.isSpace).count))
        return Markdown.Line(kind: .code, runs: text.isEmpty ? [] : [Markdown.Run(text: String(text))])
    }
}

// MARK: - Tables

extension MarkdownReader {
    /// Reads a row of a table, or returns false when the line is not one.
    ///
    /// The rows go one under the other, their cells in a line: on a phone there is no room for the columns.
    private mutating func readRow(_ line: Words, next: Words) -> Bool {
        let isHeader = !isInTable && line.contains("|") && next.contains("|") && Self.isTableEdge(next)
        guard isHeader || (isInTable && line.contains("|")) else {
            isInTable = false
            return false
        }
        isInTable = true
        if !isHeader && Self.isTableEdge(line) { return true }
        var runs: [Markdown.Run] = []
        for cell in Self.cells(of: line) {
            if !runs.isEmpty { runs.append(Markdown.Run(text: " · ")) }
            runs += MarkdownRuns.runs(of: cell, style: Markdown.Style(isBold: isHeader))
        }
        add(Markdown.Line(kind: .row, runs: runs))
        return true
    }

    /// Whether it is the line under the header, such as `|---|:-:|`.
    private static func isTableEdge(_ line: Words) -> Bool {
        var content = line.trimmed
        if content.first == "|" { content = content.dropFirst() }
        if content.last == "|" { content = content.dropLast() }
        return content.split(separator: "|", omittingEmptySubsequences: false).allSatisfy { cell in
            var dashes = cell.trimmed
            if dashes.first == ":" { dashes = dashes.dropFirst() }
            if dashes.last == ":" { dashes = dashes.dropLast() }
            return !dashes.isEmpty && dashes.allSatisfy { $0 == "-" }
        }
    }

    /// Returns what is between the bars of a row.
    ///
    /// After a «\», a bar is one more letter.
    private static func cells(of line: Words) -> [Words] {
        var cells = [Words()]
        var isEscaped = false
        for letter in line.trimmed {
            if letter == "|", isEscaped {
                cells[cells.count - 1].removeLast()
                cells[cells.count - 1].append(letter)
            } else if letter == "|" {
                cells.append(Words())
            } else {
                cells[cells.count - 1].append(letter)
            }
            isEscaped = letter == "\\"
        }
        return cells.map(\.trimmed).filter { !$0.isEmpty }
    }
}

// MARK: - The rest

extension MarkdownReader {
    private mutating func block(_ line: Words) -> Markdown.Line {
        let indent = line.prefix(while: \.isSpace).reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
        let words = line.trimmed
        let isRule = indent <= 3 && Self.isRule(words)
        if !isRule {
            if let item = item(words, indent: indent) { return item }
            // What goes on under an item, as far in as it is.
            if !indents.isEmpty, indent >= 2 {
                return Markdown.Line(kind: .item(marker: "", depth: depth), runs: MarkdownRuns.runs(of: words))
            }
        }
        indents = []
        if isRule { return Markdown.Line(kind: .rule, runs: []) }
        if indent <= 3, let title = Self.title(in: words) { return Markdown.Line(kind: .heading, runs: MarkdownRuns.runs(of: title)) }
        guard indent <= 3, words.first == ">" else { return Markdown.Line(kind: .text, runs: MarkdownRuns.runs(of: words)) }
        return Markdown.Line(kind: .quote, runs: MarkdownRuns.runs(of: words.drop { $0 == ">" || $0.isSpace }))
    }

    private var depth: Int { min(Self.deepest, indents.count - 1) }

    private mutating func item(_ line: Words, indent: Int) -> Markdown.Line? {
        guard var (marker, words) = Self.marker(of: line) else { return nil }
        while let last = indents.last, last >= indent { indents.removeLast() }
        indents.append(indent)
        if marker == "•", let box = Self.box(in: words) {
            marker = box
            words = words.dropFirst(3).trimmed
        }
        return Markdown.Line(kind: .item(marker: marker, depth: depth), runs: MarkdownRuns.runs(of: words))
    }

    /// Returns what an item starts with, a bullet or its number, and its words.
    private static func marker(of line: Words) -> (String, Words)? {
        let number = line.prefix { ("0"..."9").contains($0) }
        let rest = line.dropFirst(number.count)
        guard let sign = rest.first, rest.dropFirst().first?.isSpace == true else { return nil }
        let words = rest.dropFirst().trimmed
        if number.isEmpty { return "-*+•".unicodeScalars.contains(sign) ? ("•", words) : nil }
        return (sign == "." || sign == ")") && number.count <= 9 ? (String(number) + ".", words) : nil
    }

    /// Returns the box of a task of a list, such as `[x]`.
    private static func box(in words: Words) -> String? {
        guard words.dropFirst(3).first?.isSpace == true else { return nil }
        return switch String(words.prefix(3)) {
        case "[ ]": "☐"
        case "[x]", "[X]": "☑"
        default: nil
        }
    }

    private static func title(in line: Words) -> Words? {
        let marks = line.prefix { $0 == "#" }
        let rest = line.dropFirst(marks.count)
        guard (1...6).contains(marks.count), rest.first?.isSpace == true else { return nil }
        // The marks that may close it are not of it either.
        let title = rest.trimmed
        let open = title[..<(title.lastIndex { $0 != "#" }.map(title.index(after:)) ?? title.startIndex)]
        let isClosed = open.count < title.count && (open.isEmpty || open.last?.isSpace == true)
        let words = isClosed ? open.trimmed : title
        return words.isEmpty ? nil : words
    }

    /// Whether it is a line across the text: three or more of the same mark, and nothing else.
    private static func isRule(_ line: Words) -> Bool {
        let marks = line.filter { !$0.isSpace }
        guard let mark = marks.first, "-*_".unicodeScalars.contains(mark) else { return false }
        return marks.count >= 3 && marks.allSatisfy { $0 == mark }
    }
}

extension Markdown.Words {
    fileprivate var trimmed: Self {
        let start = drop(while: \.isSpace)
        return start[..<(start.lastIndex { !$0.isSpace }.map(start.index(after:)) ?? start.startIndex)]
    }
}

extension Unicode.Scalar {
    /// Whether it is what «\s» is in JavaScript.
    var isSpace: Bool { (properties.isWhitespace && self != "\u{85}") || self == "\u{FEFF}" }
}
