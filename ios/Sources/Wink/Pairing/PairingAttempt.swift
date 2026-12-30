#if os(iOS)
import SwiftUI

/// The pairing that the user makes from the connections: the code, the number that both show, and why it could not be.
@available(iOS 26, *)
@MainActor
final class PairingAttempt: ObservableObject {
    @Published var isShown = false
    @Published var digits = ""
    /// The number to compare, once the computer answers.
    @Published private(set) var number: String?
    /// What waits for the user to say that the numbers are the same.
    @Published private var confirmation: CheckedContinuation<Void, any Error>?
    /// Whether the pairing is being saved, which cannot be stopped.
    @Published private(set) var isCommitting = false
    @Published private(set) var problem: String?
    @Published private var task: Task<Void, Never>?

    var isRunning: Bool { task != nil }

    var isAsking: Bool { confirmation != nil }

    /// Forgets the last problem, as a new code is being written.
    func startWriting() {
        guard !digits.isEmpty, isShown, !isRunning else { return }
        problem = nil
    }

    /// Pairs this device with the computer that shows the code.
    ///
    /// - Parameters:
    ///   - cloud: The address of Wink Cloud.
    ///   - onPaired: What to do once it is paired.
    func start(cloud: String, onPaired: @escaping () -> Void) {
        guard !isRunning, isShown, let code = PairingCode(digits), Self.canPair(with: cloud) else { return }
        digits = ""
        problem = nil
        task = Task {
            defer { if !Task.isCancelled { end() } }
            do {
                let wasPaired = try await pair(code, cloud: cloud)
                guard wasPaired else { return }
                isShown = false
                onPaired()
            } catch {
                guard !Task.isCancelled else { return }
                problem = PairingFailure(error).words
            }
        }
    }

    /// Pairs this device.
    ///
    /// - Returns: Whether it was paired. It is not when this device can no longer be paired, as when it was paired meanwhile.
    private func pair(_ code: PairingCode, cloud: String) async throws -> Bool {
        // UIKit says that a Mac is an iPad.
        let model = Platform.isMac ? "Mac" : UIDevice.current.model
        try Task.checkCancellation()
        let exchange = try PairingExchange(code: code, relay: cloud)
        let reference = try await exchange.resolve(model: model) { try await self.confirm($0) }
        try Task.checkCancellation()
        guard Self.canPair(with: cloud) else { return false }

        isCommitting = true
        try await Wink.pair(reference: reference, relay: cloud, name: model)
        return true
    }

    private func end() {
        isCommitting = false
        number = nil
        task = nil
    }

    func cancel() {
        guard !isCommitting else { return }
        problem = nil
        task?.cancel()
        task = nil
        answer(.failure(CancellationError()))
        number = nil
        digits = ""
    }

    static func canPair(with cloud: String) -> Bool {
        Wink.connectionStatus(relay: cloud)?.canRequestPairing == true
    }
}

// MARK: - The number

@available(iOS 26, *)
extension PairingAttempt {
    /// Shows a number and waits until the user says that the computer shows the same.
    private func confirm(_ number: String) async throws {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                confirmation = continuation
                self.number = number
                if Task.isCancelled { answer(.failure(CancellationError())) }
            }
        } onCancel: {
            Task { @MainActor in answer(.failure(CancellationError())) }
        }
    }

    func agree() { answer(.success(())) }

    /// Cancels because the numbers differ.
    ///
    /// The computer still asks about its own, and the words say so.
    func refuse() {
        guard !isCommitting else { return }
        cancel()
        problem = L("Cancel on the other device too.")
    }

    private func answer(_ result: Result<Void, any Error>) {
        let waiting = confirmation
        confirmation = nil
        waiting?.resume(with: result)
    }
}

// MARK: - Why it could not be

@MainActor
extension PairingFailure {
    /// The words for the user.
    fileprivate var words: String {
        switch self {
        case .wrongCode: L("Check the six-digit code on your Mac.")
        case .expired: L("Wrong or expired code. Check it, or request a new one on your Mac.")
        case .refused: L("Pairing was not approved.")
        case .stillPaired: L("This app is still paired. Unpair it on your Mac before pairing it with another channel.")
        case .full: L("This channel cannot take more devices. Unpair one on your Mac.")
        case .rejected: L("Wink Cloud refused the pairing. Request a new code on your Mac.")
        case .cannotSave where Platform.isMac:
            L("Could not save the pairing on this Mac. Sign the app with your team in Xcode and try again.")
        case .cannotSave: L("Could not save the pairing on this device. Check its free space and try again.")
        case .unavailable: L("Wink Cloud is not available right now. Try again later.")
        case .outdated: L("Update Wink on this device to pair it.")
        case .claimed: L("Another device has already used this code. Cancel on your computer and ask for a new one.")
        case .otherAddress: L("This app and your computer use different Wink Cloud addresses.")
        case .cancelled: L("Cancelled on the other device. Ask for a new code.")
        case .unverified: L("Your computer could not be verified. Ask for a new code.")
        case .offline: L("Could not pair. Check your connection and try again.")
        }
    }
}
#endif
