// The vector files, and the values they have.
import Foundation

enum Failure: Error {
    case usage
    case missing(String)
    case contextTooLong
}

/// One row of a vector file.
///
/// A value that is not there, or is of another type, is an error.
struct Row {
    let values: [String: Any]

    var name: String { get throws { try text("name") } }

    func has(_ key: String) -> Bool { values[key] is String }

    func value<Value>(_ key: String, as type: Value.Type = Value.self) throws -> Value {
        guard let value = values[key] as? Value else { throw Failure.missing(key) }
        return value
    }

    func text(_ key: String) throws -> String { try value(key) }
    func bytes(_ key: String) throws -> Data { Data(hex: try text(key)) }
    func row(_ key: String) throws -> Row { Row(values: try value(key)) }
    func rows(_ key: String = "vectors") throws -> [Row] {
        try value(key, as: [[String: Any]].self).map { Row(values: $0) }
    }

    /// The bytes of a request, which can go on with zeros.
    func body() throws -> Data { try bytes("body") + Data(count: values["zeros"] as? Int ?? 0) }
}

struct VectorFolder {
    let url: URL

    func read(_ name: String) throws -> Row {
        let data = try Data(contentsOf: url.appendingPathComponent("\(name).json"))
        guard let values = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Failure.missing(name) }
        return Row(values: values)
    }
}

extension Data {
    /// Reads lowercase hexadecimal.
    ///
    /// What is not a digit ends the program: the files are the repository's own.
    init(hex text: String) {
        let digits = text.utf8.map { digit in
            guard let value = Character(UnicodeScalar(digit)).hexDigitValue else { fatalError("\(text.prefix(40)) is not hexadecimal") }
            return UInt8(value)
        }
        self.init(stride(from: 0, to: digits.count - 1, by: 2).map { digits[$0] << 4 | digits[$0 + 1] })
    }
}
