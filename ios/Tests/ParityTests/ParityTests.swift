#if os(macOS) || os(Linux)
import Foundation
import Testing

/// The iOS SDK and the web SDK are two implementations of one overlay: the same controls, named in ui/options.json; the same texts, from
/// the iOS catalog; the same icons, from ui/icons.json.
///
/// Both live in this repository, so these checks always run.
private let package = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()
private let ios = package.appendingPathComponent("ios/Sources/Wink")
private let web = package.appendingPathComponent("web/packages/web/src")

private func read(_ file: URL) throws -> String { try String(contentsOf: file, encoding: .utf8) }

/// Returns the code of every file of a folder that ends so, with the first argument of each call beside its parenthesis.
private func source(_ folder: URL, _ ending: String) throws -> String {
    let files = try FileManager.default.subpathsOfDirectory(atPath: folder.path).filter { $0.hasSuffix(ending) }.sorted()
    return
        try files
        .map { try read(folder.appendingPathComponent($0)) }
        .joined(separator: "\n")
        .replacing(/\(\s+/, with: "(")
}

/// Runs one of the generators in check mode: it ends with 0 when the SDKs carry what it would write.
private func check(_ script: String) throws -> Int32 {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
    process.arguments = ["-I", package.appendingPathComponent(script).path, "--check"]
    try process.run()
    process.waitUntilExit()
    return process.terminationStatus
}

/// Returns what the first group of a pattern takes, each time it is found.
private func ids(_ pattern: String, in text: String) throws -> Set<String> {
    let regex = try NSRegularExpression(pattern: pattern)
    return Set(
        regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap {
            Range($0.range(at: 1), in: text).map { String(text[$0]) }
        }
    )
}

@Test func bothSDKsHaveEveryOption() throws {
    let options =
        try JSONSerialization.jsonObject(with: Data(contentsOf: package.appendingPathComponent("ui/options.json"))) as? [String: Any]
    let listed = options?["options"] as? [[String: Any]] ?? []
    #expect(listed.count >= 10)
    let swift = try source(ios, ".swift")
    let js = try source(web, ".js")
    // An option of the web is in its markup, or is the first word that a function that draws a button takes.
    let webOption = #"(?:data-option="|\bconnectionHelp\("|\bbutton\("|\bbuttonHTML\("\w+", ")([a-z-]+)""#
    let onWeb = try ids(webOption, in: js)
    for option in listed {
        let id = try #require(option["id"] as? String)
        let only = option["only"] as? String
        #expect(only == nil || ["ios", "web"].contains(only) && option["where"] is String, "\(id) says why")
        // The tools take their id as their first argument; the rest carry it whole.
        #expect((swift.contains("\"wink.\(id)\"") || swift.contains("tool(\"\(id)\"")) == (only != "web"), "iOS and \(id)")
        #expect(onWeb.contains(id) == (only != "ios"), "the web and \(id)")
    }
    // And no control of either is left out of the list: one that only one of them has says so, and what the other does.
    let onIOS = try ids(#""wink\.([a-z-]+)""#, in: swift).union(ids(#"\btool\("([a-z-]+)""#, in: swift))
    let unlisted = onIOS.union(onWeb).subtracting(listed.compactMap { $0["id"] as? String }).sorted()
    #expect(onIOS.count > 30 && onWeb.count > 30 && unlisted.isEmpty, "ui/options.json does not have them: \(unlisted)")
}

@Test func everyTextOfTheCatalogIsSaidSomewhere() throws {
    #expect(try check("scripts/unused-texts.py") == 0, "Localizable.xcstrings has texts neither SDK says: run scripts/unused-texts.py")
}

@Test func bothSDKsSayTheTextsOfTheCatalog() throws {
    #expect(
        try check("scripts/missing-texts.py") == 0,
        "an SDK says what Localizable.xcstrings does not have: run scripts/missing-texts.py"
    )
}

@Test func bothSDKsDrawTheSameIcons() throws {
    // ui/icons.json is the one source; ios/Sources/Wink/Design/Icons.swift and web/packages/web/src/icons.js carry copies made by
    // scripts/icons.py.
    #expect(
        try check("scripts/icons.py") == 0,
        "ios/Sources/Wink/Design/Icons.swift or web/packages/web/src/icons.js differ from ui/icons.json: run scripts/icons.py"
    )
}

@Test func bothSDKsTakeTheScreenTheSameWay() throws {
    #expect(try read(ios.appendingPathComponent("Wink.swift")).contains("public static func screen(metadata: [String: String])"))
    #expect(try source(web, ".js").contains("screen: metadata =>"))
}
#endif
