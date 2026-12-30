/// Why an object of the sealed format was refused.
///
/// The raw values are the names that docs/SEALED-FORMAT.md and the test vectors give them.
public enum SealError: String, Error {
    /// It does not have the layout that it should.
    case malformed
    /// It uses a suite that this reader does not know.
    case unknownSuite = "unknown_suite"
    /// A public key is not one that can be used.
    case badKey = "bad_key"
    /// The signature is not its sender's.
    case badSignature = "bad_signature"
    /// It belongs to another channel.
    case wrongChannel = "wrong_channel"
    /// The sender is nobody that the reader trusts.
    case unknownSender = "unknown_sender"
    /// It is too old to be opened.
    case stale
    /// It comes from later than the reader's clock, so the reader keeps it to try again.
    case future
    /// The reader has already acted on it.
    case seen
    /// It is for somebody else.
    case notAddressed = "not_addressed"
    /// It is of a kind that this reader does not take.
    case wrongKind = "wrong_kind"
    /// It cannot be decrypted.
    case cannotOpen = "cannot_open"
    /// The padding is not the one that sealing makes.
    case badPadding = "bad_padding"
    /// The document is not a JSON object.
    case badDocument = "bad_document"
    /// The document does not say the same as the header.
    case disagrees
    /// It is a presence from before the one that the reader holds.
    case olderPresence = "older_presence"
    /// The reference to an invitation is not written as it should.
    case badReference = "bad_reference"
    /// The invitation is another computer's.
    case wrongHost = "wrong_host"
    /// The invitation was not made with the secret of its reference.
    case wrongSecret = "wrong_secret"
    /// The invitation is past its time.
    case expired
    /// The computer knows no such invitation.
    case unknownInvitation = "unknown_invitation"
    /// The invitation has already served.
    case used
    /// The device does not prove that it had the invitation.
    case badProof = "bad_proof"
    /// The name of a device cannot be read.
    case badLabel = "bad_label"
    /// It has somebody else's keys.
    case wrongKeys = "wrong_keys"
    /// It is for another address of Wink Cloud, or for one that Wink does not use.
    case wrongOrigin = "wrong_origin"
    /// The challenge of a session is missing or is not the one that was given.
    case badChallenge = "bad_challenge"
}

/// Throws `error` unless `condition` holds.
func require(_ condition: Bool, _ error: SealError = .malformed) throws {
    guard condition else { throw error }
}
