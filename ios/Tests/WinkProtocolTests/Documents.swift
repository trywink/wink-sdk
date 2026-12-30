import Foundation

@testable import WinkProtocol

/// Reads a document as the protocol writes it.
func decode<Document: Decodable>(_ type: Document.Type, _ json: String) throws -> Document {
    try WinkProtocol.decoder().decode(type, from: Data(json.utf8))
}

/// Writes a document as the protocol does.
func encode(_ document: some Encodable) throws -> String {
    try String(decoding: WinkProtocol.encoder().encode(document), as: UTF8.self)
}
