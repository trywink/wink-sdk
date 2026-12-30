import Foundation

/// What something is signed, encrypted or derived for, so that it never passes for something else.
enum Purpose: String {
    // What a signature is of.
    case envelope
    case channelRequest = "channel"
    case invitation
    case enrolment = "enrol"
    case certificate
    case session

    // What is encrypted to a key.
    case contentKey = "cek"
    case deviceName = "label"

    // What is derived from the secret of an invitation.
    case invitationIdentifier = "invitation id"
    case cloudTag = "cloud tag"
    case enrolmentProof = "enrol proof"

    /// The bytes that stand for it.
    var label: Data { Data("wink/sealed/1 \(rawValue)".utf8) }
}
