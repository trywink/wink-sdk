// The checks of each vector file.
import CryptoKit
import Foundation

struct Checks {
    let folder: VectorFolder
    private(set) var passed = 0
    private(set) var failed = 0
    /// The keys of each party, by its name in the files.
    private var seeds: [String: Data] = [:]
    private var signingKeys: [String: Data] = [:]

    init(folder: VectorFolder) { self.folder = folder }

    mutating func run() throws {
        try checkKeys()
        try checkPrimitives()
        try checkEnvelopes()
        try checkFiles()
        try checkPairing()
        try checkCloudSignatures()
        try checkCloudKeys()
        try checkInvitations()
    }

    private mutating func expect(_ what: String, _ isRight: Bool) {
        if isRight {
            passed += 1
        } else {
            failed += 1
            print("FAIL \(what)")
        }
    }

    private func signingKey(of party: String) throws -> Data {
        guard let key = signingKeys[party] else { throw Failure.missing(party) }
        return key
    }

    private func seed(of party: String) throws -> Data {
        guard let seed = seeds[party] else { throw Failure.missing(party) }
        return seed
    }
}

// MARK: - Keys and primitives

extension Checks {
    private mutating func checkKeys() throws {
        for row in try folder.read("keys").rows() {
            let name = try row.name
            let receiving = try XWingMLKEM768X25519.PrivateKey(seedRepresentation: row.bytes("xwingSeed"), publicKey: nil)
            let mlDSA = try MLDSA65.PrivateKey(seedRepresentation: row.bytes("mldsaSeed"), publicKey: nil)
            let ed25519 = try Curve25519.Signing.PrivateKey(rawRepresentation: row.bytes("ed25519Seed"))
            let signingKey = mlDSA.publicKey.rawRepresentation + ed25519.publicKey.rawRepresentation
            let receivingKey = receiving.publicKey.rawRepresentation
            seeds[name] = try row.bytes("xwingSeed")
            signingKeys[name] = signingKey
            try expect("\(name): X-Wing public key from its seed", receivingKey == row.bytes("receivingPublicKey"))
            try expect("\(name): signing public key from its seeds", signingKey == row.bytes("signingPublicKey"))
            try expect("\(name): kid", kid(signingKey) == row.bytes("kid"))
            let hasProblem = KeyChecks.problem(ofSigning: signingKey) != nil || KeyChecks.problem(ofReceiving: receivingKey) != nil
            expect("\(name): its keys pass the checks of a public key", !hasProblem)

            // CryptoKit's own signature, verified the same way: what an Apple sender would produce.
            let data = Data("x".utf8)
            let own = try CompositeSignature.sign(data, context: Data("wink/sealed/1 envelope".utf8), mlDSA: mlDSA, ed25519: ed25519)
            let isValid = CompositeSignature.isValid(own, of: data, label: "envelope", key: signingKey)
            expect("\(name): CryptoKit's own composite signature verifies", isValid)
        }
    }

    private mutating func checkPrimitives() throws {
        let primitives = try folder.read("primitives")
        for row in try primitives.rows("signatures") { try checkSignature(row) }
        for row in try primitives.rows("hpkeRefusals") { try checkKeyWrapRefusal(row) }
        for row in try primitives.rows("sealRefusals") { try checkSealRefusal(row) }
        for row in try primitives.rows("hpke") {
            let opened = try keyWrap(of: row).open(
                seed: seed(of: row.text("recipient")),
                info: row.bytes("info"),
                additionalData: row.bytes("aad")
            )
            try expect("hpke \(try row.name)", opened == row.bytes("plaintext"))
        }
    }

    private mutating func checkSignature(_ row: Row) throws {
        let name = try row.name
        let key = try row.has("signingPublicKey") ? row.bytes("signingPublicKey") : signingKey(of: row.text("signer"))
        let isLabelHex = row.values["labelHex"] as? Bool == true
        let context = try isLabelHex ? row.bytes("label") : Data(row.text("label").utf8)
        let (data, signature) = try (row.bytes("data"), row.bytes("signature"))
        let isValid = CompositeSignature.isValid(signature, of: data, context: context, key: key)
        let shouldBeValid: Bool = try row.value("valid")
        expect("signature \(name)", isValid == shouldBeValid)

        // Where the key is what is wrong, what CryptoKit says by itself.
        guard name.hasPrefix("S14") || name.hasPrefix("S15") else { return }
        let isAccepted = CompositeSignature.isValidForCryptoKit(signature, of: data, context: context, key: key)
        let problem = KeyChecks.problem(ofEd25519: key.suffix(32), checksTorsion: false)
        print("  \(name.prefix(3)): CryptoKit alone \(isAccepted ? "accepts" : "refuses"); the key check: \(problem?.rawValue ?? "passes")")
    }

    private mutating func checkKeyWrapRefusal(_ row: Row) throws {
        let (name, wrap) = try (row.name, keyWrap(of: row))
        let (seed, info, additionalData) = try (seed(of: row.text("recipient")), row.bytes("info"), row.bytes("aad"))
        let plaintext = try row.bytes("plaintext")
        let opens: Bool = try row.value("valid")
        let opened = wrap.open(seed: seed, info: info, additionalData: additionalData)
        let openedByCryptoKit = wrap.openWithCryptoKit(seed: seed, info: info, additionalData: additionalData)
        expect("HPKE «\(name)»: \(opens ? "opens" : "refused")", (opened == plaintext) == opens)
        expect("HPKE «\(name)»: CryptoKit alone agrees", (openedByCryptoKit == plaintext) == opens)
    }

    private mutating func checkSealRefusal(_ row: Row) throws {
        let (name, bytes) = try (row.name, row.bytes("receivingPublicKey"))
        let key = try? XWingMLKEM768X25519.PublicKey(rawRepresentation: bytes)
        let sender = key.flatMap { try? HPKE.Sender(recipientKey: $0, ciphersuite: WrappedKey.ciphersuite, info: Data()) }
        print("  seal to «\(name)»: CryptoKit alone \(sender == nil ? "refuses" : "seals")")
        expect("seal to «\(name)»: the key is refused", KeyChecks.problem(ofReceiving: bytes) != nil)
    }

    private func keyWrap(of row: Row) throws -> WrappedKey {
        try WrappedKey(encapsulated: row.bytes("enc"), ciphertext: row.bytes("ct"))
    }
}

// MARK: - Envelopes, files and pairing

extension Checks {
    private mutating func checkEnvelopes() throws {
        let file = try folder.read("envelopes")
        let channel = try file.bytes("channel")
        let names = Dictionary(uniqueKeysWithValues: signingKeys.map { (kid($1), $0) })
        for row in try file.rows() {
            let name = try row.name
            guard let envelope = SealedEnvelope(try row.bytes("envelope")) else {
                expect("\(name): parses", false)
                continue
            }
            let id = Data(try row.text("id").utf8)
            let isAsGiven = envelope.channel == channel && envelope.id == id
            expect("\(name): header is 88 + 1184·r + 25·f, id as given", isAsGiven)
            expect("\(name): signature", isSigned(envelope, by: try signingKey(of: row.text("sender"))))
            for (index, recipient) in envelope.to.enumerated() {
                let party = names[recipient] ?? "?"
                let document = envelope.document(for: index, seed: seeds[party] ?? Data())
                expect("\(name): \(party) opens the body; padding minimal and zero", document == Data(try row.text("document").utf8))
            }
        }
    }

    private func isSigned(_ envelope: SealedEnvelope, by key: Data) -> Bool {
        CompositeSignature.isValid(envelope.signature, of: envelope.signed, label: "envelope", key: key)
    }

    /// The files of one chunk, whose bytes are in the vectors.
    private mutating func checkFiles() throws {
        for row in try folder.read("files").rows() where row.has("ciphertext") {
            guard let chunk = try row.rows("chunks").first else { throw Failure.missing("chunks") }
            let opened = openGCM(try row.bytes("ciphertext"), key: try row.bytes("key"), nonce: try chunk.bytes("nonce"))
            let size: Int = try row.value("plaintextSize")
            expect("file \(try row.name)", opened == Data((0..<size).map { UInt8($0 % 251) }))
        }
    }

    private mutating func checkPairing() throws {
        let labels = [
            "channel request": "channel", "invitation": "invitation", "enrolment": "enrol", "certificate": "certificate",
            "session proof": "session",
        ]
        var tagHash = Data()
        for row in try folder.read("pairing").rows() {
            let (name, bytes) = try (row.name, row.bytes("bytes"))
            guard let label = labels[name] else { throw Failure.missing(name) }
            let signed = bytes.dropLast(CompositeSignature.length)
            let signature = bytes.suffix(CompositeSignature.length)
            let key = try signingKey(of: row.text("signer"))
            expect("\(name): signature", CompositeSignature.isValid(signature, of: signed, label: label, key: key))
            if name == "invitation" {
                let secret = try row.bytes("secret")
                let invitation = SealedInvitation(bytes)
                tagHash = invitation?.tagHash ?? Data()
                let isRight = invitation?.id == SealedInvitation.id(of: secret) && tagHash == sha256(SealedInvitation.cloudTag(of: secret))
                expect("invitation: id and SHA-256 of the cloud tag", isRight)
            }
            if name == "enrolment" { try checkEnrolment(bytes, label: row.text("label"), tagHash: tagHash) }
        }
    }

    private mutating func checkEnrolment(_ bytes: Data, label: String, tagHash: Data) throws {
        var reader = ByteReader(bytes)
        // After its format and suite; before its proof.
        guard reader.take(2) != nil, let channel = reader.take(16), reader.take(16) != nil, let tag = reader.take(16),
            let signingKey = reader.take(KeyChecks.signingLength), reader.take(KeyChecks.receivingLength + 32) != nil,
            let sealed = reader.take(1200)
        else { return expect("enrolment: parses", false) }
        expect("enrolment: Wink Cloud's tag check", sha256(tag) == tagHash)
        let context = channel + kid(signingKey)
        let opened = WrappedKey(sealed).open(
            seed: try seed(of: "host"),
            info: Data("wink/sealed/1 label".utf8),
            additionalData: context
        )
        let text = Data(label.utf8)
        expect("enrolment: label, padded to 64 bytes", bytes.count == 7855 && opened == text + Data(count: 64 - text.count))
    }
}

// MARK: - What Wink Cloud and a device refuse

extension Checks {
    /// The answers that come before the signature is looked at.
    private static let earlierAnswers: Set<String> = [
        "unauthorized", "revoked", "not_enrolled", "inactive", "too_large", "malformed", "unsupported_format", "unsupported_suite",
        "wrong_channel", "wrong_sender", "kind_not_allowed", "bad_recipient",
    ]

    /// Wink Cloud's signature check, on every envelope that reaches it: every check before it passed.
    private mutating func checkCloudSignatures() throws {
        let posted = try folder.read("refusals").rows().filter { try $0.text("request") == "POST /envelopes" }
        for row in posted {
            let answer = try expectedError(of: row)
            if let answer, Self.earlierAnswers.contains(answer) { continue }
            guard let sender = row.values["session"] as? String else { continue }
            let name = try row.name
            guard let envelope = SealedEnvelope(try row.body()) else {
                expect("cloud «\(name)»: parses", false)
                continue
            }
            let isRefused = answer == "bad_signature"
            let isValid = isSigned(envelope, by: try signingKey(of: sender))
            expect("cloud «\(name)»: signature \(isRefused ? "refused" : "valid")", isValid != isRefused)
        }
    }

    /// The keys of every channel request and enrolment, refused exactly where the vector says `bad_key`.
    private mutating func checkCloudKeys() throws {
        let keysAt = ["POST /v2/channels": 2, "POST /devices": 50]
        for row in try folder.read("refusals").rows() {
            let request = try row.text("request")
            guard let start = keysAt[request] else { continue }
            var reader = ByteReader(try row.bytes("body"))
            guard let head = reader.take(start), head.prefix(2) == Data([1, 1]), let signing = reader.take(KeyChecks.signingLength),
                let receiving = reader.take(KeyChecks.receivingLength)
            else { continue }
            let hasProblem = KeyChecks.problem(ofSigning: signing) != nil || KeyChecks.problem(ofReceiving: receiving) != nil
            let isRefused = try expectedError(of: row) == "bad_key"
            expect("keys of «\(request): \(try row.name)»: \(isRefused ? "refused" : "pass")", hasProblem == isRefused)
        }
    }

    private mutating func checkInvitations() throws {
        for row in try folder.read("readers").rows("invitations") {
            let expected = try row.row("expect")
            let isOpen = expected.values["open"] as? Bool == true
            let wanted = try isOpen ? "open" : expected.text("drop")
            let answer = SealedInvitation.answer(
                reference: try row.text("reference"),
                bytes: try row.bytes("invitation"),
                now: try row.value("now")
            )
            expect("invitation «\(try row.name)»: \(wanted)", answer == wanted)
        }
    }

    private func expectedError(of row: Row) throws -> String? { try row.row("expect").values["error"] as? String }
}
