import Foundation
import XCTest

@testable import WinkSealed

/// One object of a file of vectors.
typealias Row = [String: Any]

extension Row {
    func text(_ key: String) -> String { self[key] as! String }

    func rows(_ key: String = "vectors") -> [Row] { self[key] as! [Row] }

    /// Bytes that are written in hexadecimal.
    func bytes(_ key: String) -> Data {
        let digits = Array(text(key))
        return Data(stride(from: 0, to: digits.count, by: 2).map { UInt8(String(digits[$0...($0 + 1)]), radix: 16)! })
    }

    /// A time that is written in milliseconds since 1970.
    func time(_ key: String) -> Date? {
        (self[key] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
    }

    /// A time that is written in ISO 8601.
    func isoTime(_ key: String) -> Date? {
        (self[key] as? String).flatMap { ISO8601DateFormatter().date(from: $0) }
    }
}

/// The files of docs/vectors/sealed-1.
enum VectorFile: String, CaseIterable {
    case envelopes, files, keys, pairing, primitives, readers, refusals

    private static let folder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .appendingPathComponent("docs/vectors/sealed-1")

    static func checksums() throws -> [String] {
        let text = try String(contentsOf: folder.appendingPathComponent("SHA256SUMS"), encoding: .utf8)
        return text.split(separator: "\n").map(String.init)
    }

    var name: String { rawValue + ".json" }

    func bytes() throws -> Data { try Data(contentsOf: Self.folder.appendingPathComponent(name)) }

    func read() throws -> Row { try JSONSerialization.jsonObject(with: bytes()) as! Row }
}

/// The parties that the vectors speak of, by their names: `host`, `phone` and `page`, among others.
@available(macOS 26, iOS 26, *)
struct Parties {
    private let identities: [String: Identity]

    init() throws {
        let rows = try VectorFile.keys.read().rows()
        identities = try Dictionary(
            uniqueKeysWithValues: rows.map { row in
                let seeds = row.bytes("mldsaSeed") + row.bytes("ed25519Seed") + row.bytes("xwingSeed")
                return (row.text("name"), try Identity(seeds: seeds))
            }
        )
    }

    subscript(name: String) -> Identity { identities[name]! }

    var allKeys: [PublicKeys] { identities.values.map(\.keys) }
}
