import Foundation
import WinkSealed

/// Why a pairing could not be made here, apart from what Wink Cloud and the invitation say.
enum PairingRefusal: Error {
    /// This device is paired with another channel or computer, and must be unpaired there first.
    case stillPaired
    case cannotSave
}

/// What to tell the person when a pairing fails.
///
/// The network is blamed only when it was the network.
enum PairingFailure: Equatable {
    case wrongCode, expired, refused, stillPaired, full, rejected, cannotSave, unavailable, offline
    case outdated, claimed, otherAddress, cancelled, unverified

    init(_ error: Error) {
        switch error {
        case PairingRefusal.stillPaired: self = .stillPaired
        case is PairingRefusal, is CocoaError: self = .cannotSave
        case SealError.expired, SealError.used: self = .expired
        case is SealError, is DecodingError: self = .rejected
        case let failure as RelayFailure: self.init(failure)
        default:
            if #available(iOS 26, macOS 26, *), let failure = error as? PairingExchange.Failure {
                self.init(failure)
            } else {
                self = .offline
            }
        }
    }

    private init(_ failure: RelayFailure) {
        switch failure.code {
        case "expired", "used": self = .expired
        case "too_many_devices": self = .full
        default: self = failure.isOfTheService || failure.retryAt != nil ? .unavailable : .rejected
        }
    }

    @available(iOS 26, macOS 26, *)
    private init(_ failure: PairingExchange.Failure) {
        self =
            switch failure {
            case .invalidCode: .wrongCode
            case .expired: .expired
            case .refused: .refused
            case .malformed: .rejected
            case .unavailable: .unavailable
            case .outdated: .outdated
            case .claimed: .claimed
            case .otherAddress: .otherAddress
            case .cancelled: .cancelled
            case .unverified: .unverified
            }
    }
}
