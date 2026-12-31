import Foundation
import WinkProtocol

/// What travels between a device and the computer (docs/SEALED-FORMAT.md#the-envelope).
///
/// It has a header that Wink Cloud reads, a body that only its recipients can open, and the sender's signature of both.
public struct Envelope: Sendable {
    /// What an envelope carries.
    public enum Kind: UInt8, Sendable {
        case instruction = 1
        case receipt
        case entry
        case presence
    }

    /// What it carries.
    public let kind: Kind
    /// On a receipt, the ``WinkProtocol/Receipt/State/envelopeState`` of the instruction in ``about``, and otherwise 0.
    public let state: UInt8
    /// The channel it belongs to.
    public let channel: Data
    /// Its identifier, which also says when it was sealed.
    public let id: String
    /// The instruction it is about.
    public let about: String?
    /// The kid of who sealed it.
    public let sender: Data
    /// The kids of those who can open it.
    public let recipients: [Data]
    /// The files that go with it.
    public let files: [FileEntry]

    /// The key of the body, wrapped for each of ``recipients`` in their order.
    let wrappedContentKeys: [Data]
    /// Everything before the body.
    let header: Data
    /// The padded document, encrypted.
    let body: Data
    /// When ``id`` says that it was sealed.
    let time: Date
}

/// A file that goes with an envelope.
public struct FileEntry: Sendable, Equatable {
    /// Its identifier at Wink Cloud.
    public let id: Data
    /// How many bytes it has once sealed.
    public let size: UInt64
    /// Whether it is a recording.
    public let recording: Bool

    /// Creates the entry of a file.
    ///
    /// - Throws: ``SealError/malformed`` when `id` does not have 16 bytes.
    public init(id: Data, size: UInt64, recording: Bool) throws {
        try require(id.count == ByteCount.identifier)
        self.id = id
        self.size = size
        self.recording = recording
    }
}

// MARK: - Limits

extension Envelope {
    /// The most that an envelope may measure, in bytes.
    package static let maxByteCount = 131_072
    /// How many recipients it may have.
    static let recipientCounts = 1...32
    /// The most files that may go with it.
    package static let maxFileCount = 32
    /// The most that a document may measure, in bytes.
    static let maxDocumentByteCount = 65_532
    /// The padding takes a document to a multiple of these bytes, so that its size says little of it.
    static let paddingBlock = 256
    /// How many bytes come before the document, which say how many it has.
    static let lengthPrefix = 4
}

// MARK: - Reading

extension Envelope {
    static let magic = Data("wink".utf8)

    /// Reads the parts of an envelope, without checking who sealed it.
    ///
    /// Only ``Identity/open(_:channel:trust:now:seen:latestForgotten:presenceAt:)`` checks that. Do not act on any part before.
    ///
    /// - Throws: ``SealError/malformed``, or ``SealError/unknownSuite``.
    public init(_ bytes: Data) throws {
        try require(bytes.count <= Self.maxByteCount)
        var reader = ByteReader(bytes)
        try require(try reader.read(Self.magic.count) == Self.magic)
        try reader.readFormatAndSuite()

        guard let kind = Kind(rawValue: try reader.readInteger(UInt8.self)) else { throw SealError.malformed }
        self.kind = kind
        state = try reader.readInteger(UInt8.self)
        channel = try reader.read(ByteCount.identifier)
        (id, time) = try reader.readEnvelopeIdentifier()
        about = try reader.readInstructionReference()
        sender = try reader.read(ByteCount.identifier)

        recipients = try reader.readRecipients()
        files = try reader.readFiles()
        wrappedContentKeys = try recipients.map { _ in try reader.read(ByteCount.wrappedContentKey) }
        let bodyByteCount = try reader.readBodyByteCount()
        header = bytes.dropLast(reader.remaining.count)
        body = try reader.read(bodyByteCount)
        _ = try reader.read(ByteCount.signature)

        try require(reader.remaining.isEmpty)
        try require(hasPartsOfItsKind)
    }

    /// Whether it has the parts that its kind has, and no others.
    private var hasPartsOfItsKind: Bool {
        switch kind {
        case .instruction: state == 0
        case .receipt: files.isEmpty && about != nil && (1...2).contains(state)
        case .entry, .presence: files.isEmpty && about == nil && state == 0
        }
    }
}

extension ByteReader {
    fileprivate mutating func readEnvelopeIdentifier() throws -> (id: String, time: Date) {
        let id = String(decoding: try read(ByteCount.envelopeIdentifier), as: UTF8.self)
        guard let time = WinkProtocol.time(of: id) else { throw SealError.malformed }
        return (id, time)
    }

    /// Reads the instruction that an envelope is about, or nil when there are zeros in its place.
    fileprivate mutating func readInstructionReference() throws -> String? {
        let isAbsent = remaining.prefix(ByteCount.envelopeIdentifier).allSatisfy { $0 == 0 }
        guard isAbsent else { return try readEnvelopeIdentifier().id }
        _ = try read(ByteCount.envelopeIdentifier)
        return nil
    }

    fileprivate mutating func readRecipients() throws -> [Data] {
        let count = Int(try readInteger(UInt8.self))
        try require(Envelope.recipientCounts.contains(count))
        let recipients = try (0..<count).map { _ in try read(ByteCount.identifier) }
        try require(Set(recipients).count == count)
        return recipients
    }

    fileprivate mutating func readFiles() throws -> [FileEntry] {
        let count = Int(try readInteger(UInt8.self))
        try require(count <= Envelope.maxFileCount)
        let files = try (0..<count).map { _ in
            let id = try read(ByteCount.identifier)
            let size = try readInteger(UInt64.self)
            let recording = try readInteger(UInt8.self)
            try require(recording <= 1)
            return try FileEntry(id: id, size: size, recording: recording == 1)
        }
        try require(Set(files.map(\.id)).count == count)
        return files
    }

    fileprivate mutating func readBodyByteCount() throws -> Int {
        let count = Int(try readInteger(UInt32.self))
        let paddedByteCount = count - ByteCount.tag
        let largest = Envelope.lengthPrefix + Envelope.maxDocumentByteCount
        try require((Envelope.paddingBlock...largest).contains(paddedByteCount) && paddedByteCount % Envelope.paddingBlock == 0)
        return count
    }
}

// MARK: - Body

extension Envelope {
    /// The nonce of the body, which can always be the same because every content key encrypts one body only.
    static let bodyNonce = Data(count: ByteCount.nonce)

    /// What a content key is wrapped with, so that it opens this envelope alone and for this recipient alone.
    static func contentKeyContext(channel: Data, id: String, recipient: Data) -> Data {
        channel + Data(id.utf8) + recipient
    }

    /// Returns a document as it is encrypted: how many bytes it has, the document, and zeros up to a multiple of
    /// ``paddingBlock``.
    static func padded(_ document: Data) throws -> Data {
        try require(document.count <= maxDocumentByteCount, .badDocument)
        let measured = Data(bigEndian: UInt32(document.count)) + document
        let excess = measured.count % paddingBlock
        return measured + Data(count: excess == 0 ? 0 : paddingBlock - excess)
    }

    /// Returns the document that ``padded(_:)`` was given, when `padded` is exactly what it makes.
    static func unpadded(_ padded: Data) throws -> Data {
        var reader = ByteReader(padded)
        let count = Int(try reader.readInteger(UInt32.self))
        let paddingByteCount = reader.remaining.count - count
        try require((0..<paddingBlock).contains(paddingByteCount), .badPadding)

        let document = try reader.read(count)
        try require(reader.remaining.allSatisfy { $0 == 0 }, .badPadding)
        return document
    }
}
