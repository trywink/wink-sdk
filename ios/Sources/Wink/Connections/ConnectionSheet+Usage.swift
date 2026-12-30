#if os(iOS)
import SwiftUI

@available(iOS 26, *)
extension WinkConnectionSheet {
    /// A week ending changes the local view.
    ///
    /// Only a deliberate action asks for its replacement.
    func shownUsage(in snapshot: ConnectionSnapshot) -> WeeklyUsage? {
        guard snapshot.isLinked, let usage = snapshot.panel?.usage, usage.isCurrent(at: snapshot.now) else { return nil }
        return usage
    }
}
#endif
