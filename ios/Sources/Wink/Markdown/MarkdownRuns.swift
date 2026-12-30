import Foundation

/// Reads the words of a line of Markdown with their styles: bold, italic, struck, code and links.
///
/// It counts in UTF-16, as the SDK of the web does, so that both read the same.
struct MarkdownRuns {
    private typealias Units = ArraySlice<UInt16>

    /// How many marks may be one inside another, and brackets in an address.
    private static let deepest = 6
    private static let backslash = UInt16(ascii: "\\")
    private static let tick = UInt16(ascii: "`")
    private static let tilde = UInt16(ascii: "~")
    private static let underscore = UInt16(ascii: "_")
    private static let marks: Set<UInt16> = [UInt16(ascii: "*"), underscore, tilde]
    /// After a mark that opens there are words, and not this: `*.swift` and `**/` are names of files.
    private static let notOpened = Set(".,;:/|)]}=".utf16)

    private let text: [UInt16]
    private let style: Markdown.Style
    private let depth: Int
    /// The addresses in it, by where they start.
    private let links: [Int: Links.Link]
    private var runs: [Markdown.Run] = []
    /// The words without marks that go on.
    private var plain: [UInt16] = []
    /// The marks that nothing closes from here on.
    private var unclosed: Set<[UInt16]> = []

    static func runs(of text: Markdown.Words, style: Markdown.Style = Markdown.Style()) -> [Markdown.Run] {
        runs(of: Array(Substring(text).utf16)[...], style: style, depth: 0)
    }

    private static func runs(of text: Units, style: Markdown.Style, depth: Int) -> [Markdown.Run] {
        var reader = MarkdownRuns(text: Array(text), style: style, depth: depth)
        var index = 0
        while index < reader.text.count {
            index = reader.readAddress(at: index) ?? reader.readStyled(at: index) ?? reader.readWords(at: index)
        }
        reader.endPlain()
        return reader.runs
    }

    private init(text: [UInt16], style: Markdown.Style, depth: Int) {
        self.text = text
        self.style = style
        self.depth = depth
        let found = style.link == nil ? Links.found(in: String(decoding: text, as: UTF16.self)) : []
        links = Dictionary(uniqueKeysWithValues: found.map { ($0.range.location, $0) })
    }

    /// Reads what has a style, and returns where it ends, or nil when it is only words.
    private mutating func readStyled(at index: Int) -> Int? {
        switch text[index] {
        case Self.tick: readCode(at: index)
        case UInt16(ascii: "["), UInt16(ascii: "!"): readLink(at: index)
        case let letter where Self.marks.contains(letter): readMark(at: index)
        default: nil
        }
    }

    /// Reads what is not a mark: a whole run of the same one, or the letter after a «\».
    private mutating func readWords(at index: Int) -> Int {
        if text[index] == Self.backslash, let next = unit(at: index + 1), next.isPunctuation {
            plain.append(next)
            return index + 2
        }
        let isMark = Self.marks.contains(text[index]) || text[index] == Self.tick
        let end = index + (isMark ? count(at: index) : 1)
        plain += text[index..<end]
        return end
    }

    private mutating func endPlain() {
        guard !plain.isEmpty else { return }
        runs.append(Markdown.Run(text: String(decoding: plain, as: UTF16.self), style: style))
        plain = []
    }

    private mutating func add(_ more: [Markdown.Run]) {
        endPlain()
        runs += more
    }

    private mutating func add(_ words: Units, _ change: (inout Markdown.Style) -> Void) {
        var style = style
        change(&style)
        add([Markdown.Run(text: String(decoding: words, as: UTF16.self), style: style)])
    }

    private func unit(at index: Int) -> UInt16? { text.indices.contains(index) ? text[index] : nil }

    /// Returns how many times the letter that is there goes.
    private func count(at index: Int) -> Int { text[index...].prefix { $0 == text[index] }.count }
}

// MARK: - Addresses and code

extension MarkdownRuns {
    /// Reads an address, which goes whole, whatever marks it has inside.
    private mutating func readAddress(at index: Int) -> Int? {
        guard let link = links[index] else { return nil }
        let end = index + link.range.length
        let address = String(decoding: text[index..<end], as: UTF16.self)
        add(text[index..<end]) { $0.link = address }
        return end
    }

    /// Reads what is between two runs of as many «`»: nothing in it is a mark.
    private mutating func readCode(at index: Int) -> Int? {
        let size = count(at: index)
        guard let end = endOfCode(from: index + size, size: size) else { return nil }
        var words = text[(index + size)..<end]
        let isPadded = words.first == .space && words.last == .space && words.contains { !$0.isSpace }
        if isPadded { words = words.dropFirst().dropLast() }
        add(words) { $0.isCode = true }
        return end + size
    }

    private mutating func endOfCode(from start: Int, size: Int) -> Int? {
        let mark = Array(repeating: Self.tick, count: size)
        guard !unclosed.contains(mark) else { return nil }
        var index = start
        while let found = text[index...].firstIndex(of: Self.tick) {
            let count = count(at: found)
            if count == size { return found }
            index = found + count
        }
        unclosed.insert(mark)
        return nil
    }
}

// MARK: - Links

extension MarkdownRuns {
    /// Reads `[words](address)`, and a picture too.
    ///
    /// An address that does not open leaves its words.
    private mutating func readLink(at index: Int) -> Int? {
        let start = text[index] == UInt16(ascii: "!") ? index + 1 : index
        guard unit(at: start) == UInt16(ascii: "["), style.link == nil, let middle = endOfLabel(from: start + 1), middle > start + 1,
            let end = endOfAddress(from: middle + 2)
        else { return nil }
        var address = String(decoding: text[(middle + 2)..<end], as: UTF16.self).trimmingCharacters(in: .whitespaces)
        if address.hasPrefix("<"), address.hasSuffix(">") { address = String(address.dropFirst().dropLast()) }
        var style = style
        if Links.opens(address) { style.link = address }
        add(Self.runs(of: text[(start + 1)..<middle], style: style, depth: depth + 1))
        return end + 1
    }

    /// Returns where the «](» of some words is, with no other «[» in them.
    private func endOfLabel(from start: Int) -> Int? {
        var index = start
        while let letter = unit(at: index), letter != UInt16(ascii: "[") {
            if letter == UInt16(ascii: "]"), unit(at: index + 1) == UInt16(ascii: "(") { return index }
            index += 1
        }
        return nil
    }

    private func endOfAddress(from start: Int) -> Int? {
        var index = start
        var open = 0
        while let letter = unit(at: index), open <= Self.deepest {
            if letter == UInt16(ascii: "(") { open += 1 }
            if letter == UInt16(ascii: ")") {
                if open == 0 { return index }
                open -= 1
            }
            index += 1
        }
        return nil
    }
}

// MARK: - Bold, italic and struck

extension MarkdownRuns {
    /// Reads `**bold**`, `*italic*` or `~~struck~~`: what is between two marks, when both are beside its words.
    private mutating func readMark(at index: Int) -> Int? {
        let letter = text[index]
        let count = count(at: index)
        guard depth < Self.deepest, let next = unit(at: index + count), !next.isSpace, !Self.notOpened.contains(next) else { return nil }
        if letter == Self.underscore, index > 0, text[index - 1].isWord { return nil }
        for size in Self.sizes(of: letter, count: count) {
            guard let end = endOfMark(letter, size: size, from: index + count) else { continue }
            var style = style
            if letter == Self.tilde { style.isStruck = true }
            if letter != Self.tilde, size >= 2 { style.isBold = true }
            if letter != Self.tilde, size != 2 { style.isItalic = true }
            add(Self.runs(of: text[(index + size)..<end], style: style, depth: depth + 1))
            return end + size
        }
        return nil
    }

    /// Returns the marks that a run may be, the longest first.
    ///
    /// Three can be of two marks that end apart.
    private static func sizes(of letter: UInt16, count: Int) -> [Int] {
        if letter == tilde { return count == 2 ? [2] : [] }
        return switch count {
        case 1, 2: [count]
        case 3: [3, 2, 1]
        default: []
        }
    }

    private mutating func endOfMark(_ letter: UInt16, size: Int, from start: Int) -> Int? {
        let mark = Array(repeating: letter, count: size)
        guard !unclosed.contains(mark) else { return nil }
        var index = start
        while index < text.count {
            guard text[index] == letter else {
                index += text[index] == Self.backslash ? 2 : 1
                continue
            }
            let count = count(at: index)
            let isInWord = letter == Self.underscore && unit(at: index + count)?.isWord == true
            let isBesideWords = !text[index - 1].isSpace && !isInWord
            if isBesideWords, count >= size, !(size == 1 && count == 2) { return index + count - size }
            index += count
        }
        unclosed.insert(mark)
        return nil
    }
}

extension UInt16 {
    fileprivate static let space = UInt16(ascii: " ")

    fileprivate init(ascii scalar: Unicode.Scalar) { self = UInt16(scalar.value) }

    private var properties: Unicode.Scalar.Properties? { Unicode.Scalar(self)?.properties }

    fileprivate var isSpace: Bool { Unicode.Scalar(self)?.isSpace == true }

    /// Whether it is a letter or a digit.
    fileprivate var isWord: Bool { properties?.isAlphabetic == true || properties?.numericType != nil }

    /// Whether a «\» before it takes away what it would mean.
    fileprivate var isPunctuation: Bool {
        self < 128 && Unicode.Scalar(self).map { !CharacterSet.alphanumerics.contains($0) && $0.value > 32 && $0.value != 127 } == true
    }
}
