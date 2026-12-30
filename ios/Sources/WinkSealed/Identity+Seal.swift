import Foundation
import WinkProtocol

@available(macOS 26, iOS 26, *)
extension Identity {
    /// Seals a document for its recipients (docs/SEALED-FORMAT.md#sealing).
    ///
    /// An `id` is sealed once. To send the same document again, send the same bytes.
    ///
    /// - Parameters:
    ///   - document: The document, in JSON.
    ///   - kind: What it is.
    ///   - state: With a receipt, its state's ``WinkProtocol/Receipt/State/envelopeState``.
    ///   - channel: The channel that all of them belong to.
    ///   - id: The identifier of the envelope.
    ///   - about: The instruction that it is about.
    ///   - recipients: Who can open it. An instruction has one only.
    ///   - files: The files that go with it, in the order of the document's attachments.
    /// - Returns: The bytes of the envelope.
    /// - Throws: A ``SealError`` when a reader would refuse it.
    public func seal(
        _ document: Data,
        kind: Envelope.Kind,
        state: UInt8 = 0,
        channel: Data,
        id: String,
        about: String? = nil,
        recipients: [PublicKeys],
        files: [FileEntry] = []
    ) throws -> Data {
        let identifiers = [id] + (about.map { [$0] } ?? [])
        try require(channel.count == ByteCount.identifier && identifiers.allSatisfy { WinkProtocol.time(of: $0) != nil })
        try require(Envelope.recipientCounts.contains(recipients.count) && files.count <= Envelope.maxFileCount)
        try require(kind != .instruction || recipients.count == 1)
        let padded = try Envelope.padded(document)
        let contentKey = SealingSuite.randomBytes(ByteCount.contentKey)

        var header = Envelope.magic + SealingSuite.formatAndSuite + [kind.rawValue, state] + channel + Data(id.utf8)
        header += about.map { Data($0.utf8) } ?? Data(count: ByteCount.envelopeIdentifier)
        header += keys.kid
        header.append(UInt8(recipients.count))
        for recipient in recipients { header += recipient.kid }
        header.append(UInt8(files.count))
        for file in files { header += file.id + Data(bigEndian: file.size) + [file.recording ? 1 : 0] }
        for recipient in recipients {
            let context = Envelope.contentKeyContext(channel: channel, id: id, recipient: recipient.kid)
            header += try recipient.wrap(contentKey, info: Purpose.contentKey.label, aad: context)
        }
        header += Data(bigEndian: UInt32(padded.count + ByteCount.tag))

        let body = try SealingSuite.encrypt(padded, key: contentKey, nonce: Envelope.bodyNonce, authenticating: header)
        let bytes = try signed(header + body, for: .envelope)
        try Self.checkThatAReaderTakes(bytes, with: document)
        return bytes
    }

    private static func checkThatAReaderTakes(_ bytes: Data, with document: Data) throws {
        let envelope = try Envelope(bytes)
        try require(SealedDocument(document).agrees(with: envelope), .disagrees)
    }
}
