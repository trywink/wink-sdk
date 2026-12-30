/// How many bytes each value of the sealed format takes (docs/SEALED-FORMAT.md#suite-1).
package enum ByteCount {
    // MARK: - Keys

    /// The seed of any private key, and the seed inside an ML-KEM-768 public key.
    static let seed = 32

    static let mldsaKey = 1_952
    static let ed25519Key = 32
    /// A signing public key: ML-DSA-65 and Ed25519.
    static let signingKey = mldsaKey + ed25519Key

    static let mlkemKey = 1_184
    static let x25519Key = 32
    /// A receiving public key: ML-KEM-768 and X25519.
    static let receivingKey = mlkemKey + x25519Key

    // MARK: - Signatures and digests

    static let mldsaSignature = 3_309
    static let ed25519Signature = 64
    /// A signature: ML-DSA-65 and Ed25519.
    static let signature = mldsaSignature + ed25519Signature

    /// A SHA-256.
    static let digest = 32

    // MARK: - Encryption

    /// The AES-256 key of a document or a file.
    static let contentKey = 32
    /// The nonce of AES-GCM.
    static let nonce = 12
    /// What AES-GCM adds to what it encrypts.
    static let tag = 16
    /// What a wrapped value begins with: an ML-KEM-768 ciphertext and an X25519 key.
    static let encapsulatedKey = 1_088 + x25519Key
    /// A content key, wrapped for a recipient.
    static let wrappedContentKey = encapsulatedKey + contentKey + tag

    // MARK: - Identifiers

    /// The identifier of a channel, a party, a file or an invitation.
    package static let identifier = 16
    /// The identifier of an envelope, in ASCII.
    static let envelopeIdentifier = 21

    // MARK: - Pairing

    /// The secret of an invitation.
    static let invitationSecret = 16
    /// What Wink Cloud knows an invitation's holder by, which is made from the secret.
    static let invitationTag = 16
    /// A code that proves that somebody has the secret.
    static let proof = 32
    /// The name of a device, padded.
    static let deviceName = 64
    /// The name of a device, padded and wrapped for the computer.
    static let wrappedDeviceName = encapsulatedKey + deviceName + tag

    // MARK: - Signed objects

    static let channelRequest = 6_575
    static let invitation = 6_649
    static let enrolment = 7_855
    static let certificate = 6_616
}
