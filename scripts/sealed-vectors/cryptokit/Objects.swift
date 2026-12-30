// The objects of docs/SEALED-FORMAT.md, read from their bytes by the document's tables.
import CryptoKit
import Foundation

/// Reads fields one after another.
///
/// Nil when there are not enough bytes.
struct ByteReader {
    let bytes: Data
    private(set) var offset = 0

    init(_ bytes: Data) { self.bytes = Data(bytes) }

    var isAtEnd: Bool { offset == bytes.count }

    mutating func take(_ count: Int) -> Data? {
        guard offset + count <= bytes.count else { return nil }
        defer { offset += count }
        return bytes.subdata(in: offset..<(offset + count))
    }

    mutating func takeMany(_ count: Int, of length: Int) -> [Data]? {
        var fields: [Data] = []
        for _ in 0..<count {
            guard let field = take(length) else { return nil }
            fields.append(field)
        }
        return fields
    }
}

extension Data {
    /// The number that its bytes write, the highest first.
    var bigEndian: Int { reduce(0) { $0 << 8 | Int($1) } }
}

struct SealedEnvelope {
    static let signatureLength = CompositeSignature.length
    private static let start = Data("wink".utf8) + [1, 1]

    let channel: Data
    let id: Data
    let to: [Data]
    let keys: [WrappedKey]
    let header: Data
    let body: Data
    /// What its signature covers: the header and the body.
    let signed: Data
    let signature: Data

    init?(_ bytes: Data) {
        var reader = ByteReader(bytes)
        // Its kind and state; then what it is about and who it is from; then its files. None is needed here.
        guard reader.take(6) == Self.start, reader.take(2) != nil,
            let channel = reader.take(16), let id = reader.take(21), reader.take(21 + 16) != nil,
            let recipients = reader.take(1)?.first, let to = reader.takeMany(Int(recipients), of: 16),
            let files = reader.take(1)?.first, reader.take(25 * Int(files)) != nil,
            let keys = reader.takeMany(Int(recipients), of: WrappedKey.encapsulatedLength + 48),
            let length = reader.take(4)?.bigEndian
        else { return nil }
        header = reader.bytes.prefix(reader.offset)
        guard (272...65552).contains(length), (length - 16) % 256 == 0,
            let body = reader.take(length), let signature = reader.take(Self.signatureLength), reader.isAtEnd
        else { return nil }
        self.channel = channel
        self.id = id
        self.to = to
        self.keys = keys.map { WrappedKey($0) }
        self.body = body
        signed = header + body
        self.signature = signature
    }

    /// The document inside, for one of its recipients.
    ///
    /// Nil when it does not open, or its padding is not the shortest one, all of zeros.
    func document(for recipient: Int, seed: Data) -> Data? {
        let context = channel + id + to[recipient]
        guard let key = keys[recipient].open(seed: seed, info: Data("wink/sealed/1 cek".utf8), additionalData: context),
            let padded = openGCM(body, key: key, nonce: Data(count: 12), additionalData: header)
        else { return nil }
        let length = padded.prefix(4).bigEndian
        let shortest = max(256, (4 + length + 255) / 256 * 256)
        let padding = padded.dropFirst(4 + length)
        guard padded.count == shortest, padding.allSatisfy({ $0 == 0 }) else { return nil }
        return padded.dropFirst(4).prefix(length)
    }
}

/// What a computer publishes for a device to link with it.
struct SealedInvitation {
    static let length = 6649
    private static let signedLength = length - CompositeSignature.length

    let channel: Data
    let id: Data
    let expires: Int
    let tagHash: Data
    let hostSigning: Data
    let hostReceiving: Data
    let signed: Data
    let signature: Data

    /// The bytes after its format, suite, role and uses.
    init?(_ bytes: Data) {
        var reader = ByteReader(bytes)
        guard bytes.count == Self.length, reader.take(4) != nil,
            let channel = reader.take(16), let id = reader.take(16), let expires = reader.take(8), let tagHash = reader.take(32),
            let hostSigning = reader.take(KeyChecks.signingLength), let hostReceiving = reader.take(KeyChecks.receivingLength)
        else { return nil }
        self.channel = channel
        self.id = id
        self.expires = expires.bigEndian
        self.tagHash = tagHash
        self.hostSigning = hostSigning
        self.hostReceiving = hostReceiving
        signed = bytes.prefix(Self.signedLength)
        signature = bytes.suffix(CompositeSignature.length)
    }

    static func id(of secret: Data) -> Data {
        sha256(Data("wink/sealed/1 invitation id".utf8) + [0] + secret).prefix(16)
    }

    static func cloudTag(of secret: Data) -> Data {
        let code = HMAC<SHA256>.authenticationCode(for: Data("wink/sealed/1 cloud tag".utf8), using: SymmetricKey(data: secret))
        return Data(code).prefix(16)
    }

    /// What a device checks of an invitation, in order: "open", or the reason to drop it.
    static func answer(reference text: String, bytes: Data, now: Int) -> String {
        guard let reference = Reference(text) else { return "bad_reference" }
        guard bytes.count == length, bytes[0] == 1 else { return "malformed" }
        guard bytes[1] == 1 else { return "unknown_suite" }
        guard bytes[2] == 1, bytes[3] == 1, let invitation = SealedInvitation(bytes) else { return "malformed" }
        return invitation.answer(to: reference, now: now)
    }

    private func answer(to reference: Reference, now: Int) -> String {
        guard channel == reference.channel else { return "wrong_channel" }
        guard kid(hostSigning) == reference.host else { return "wrong_host" }
        guard KeyChecks.problem(ofSigning: hostSigning) == nil, KeyChecks.problem(ofReceiving: hostReceiving) == nil else {
            return "bad_key"
        }
        guard CompositeSignature.isValid(signature, of: signed, label: "invitation", key: hostSigning) else { return "bad_signature" }
        let hasSecret = id == Self.id(of: reference.secret) && tagHash == sha256(Self.cloudTag(of: reference.secret))
        guard hasSecret else { return "wrong_secret" }
        return now >= expires ? "expired" : "open"
    }
}

/// What a computer hands a device to find an invitation and open it.
struct Reference {
    private static let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")

    let channel: Data
    let host: Data
    let secret: Data

    init?(_ text: String) {
        guard text.hasPrefix("WINK1-"), text.count == 83, let bytes = Self.decode(text.dropFirst(6)) else { return nil }
        channel = bytes.prefix(16)
        host = bytes.subdata(in: 16..<32)
        secret = bytes.subdata(in: 32..<48)
    }

    private static func decode(_ text: Substring) -> Data? {
        var bytes = Data()
        var bits = 0
        var value = 0
        for character in text {
            guard let digit = alphabet.firstIndex(of: character) else { return nil }
            value = ((value << 5) | digit) & 0xffff
            bits += 5
            guard bits >= 8 else { continue }
            bits -= 8
            bytes.append(UInt8((value >> bits) & 0xff))
        }
        return bytes
    }
}
