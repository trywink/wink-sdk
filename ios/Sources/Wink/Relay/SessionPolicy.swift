import WinkProtocol
import os

/// The limits that Wink Cloud gave to a pairing.
///
/// What is on the screen follows those of the pairing in use. One that is going away cannot replace them.
final class SessionPolicy: Sendable {
    private static let selected = OSAllocatedUnfairLock<SessionPolicy?>(initialState: nil)

    private let policy: OSAllocatedUnfairLock<RelayPolicy?>

    init(_ policy: RelayPolicy?) {
        let isUsable = policy?.isValid == true
        self.policy = OSAllocatedUnfairLock(initialState: isUsable ? policy : nil)
    }

    /// The limits for what is on the screen.
    static var display: RelayPolicy {
        if let current = RelayPolicy.current { return current }
        let session = selected.withLock { $0 }
        return session?.policy.withLock { $0 } ?? .bootstrap
    }

    /// Makes a pairing the one in use.
    static func select(_ session: SessionPolicy?) { selected.withLock { $0 = session } }

    func update(_ policy: RelayPolicy) { self.policy.withLock { $0 = policy } }
}
