#if targetEnvironment(macCatalyst)
import Foundation
import Security

extension Startup {
    /// Whether the system lets a debugger attach to this app.
    ///
    /// Xcode signs what it builds to run with this, and Apple takes no app that has it: neither the App Store, nor TestFlight, nor the
    /// notary.
    static var isDebuggable: Bool {
        guard let task = SecTaskCreateFromSelf(nil) else { return false }
        let entitlement = SecTaskCopyValueForEntitlement(task, "com.apple.security.get-task-allow" as CFString, nil)
        return entitlement as? Bool == true
    }

    /// Finds why Wink does not start on a Mac.
    ///
    /// As on a device, it needs both a debug build and the signature of development.
    ///
    /// - Parameters:
    ///   - current: Whether the system is one that Wink runs on.
    ///   - debug: Whether it is a debug build.
    ///   - isDebuggable: Whether it is signed for development.
    /// - Returns: The reason, or nil when Wink starts.
    static func macReason(current: Bool, debug: Bool, isDebuggable: Bool) -> Reason? {
        guard current else { return .oldMac }
        guard debug else { return .releaseBuildOnMac }
        return isDebuggable ? nil : .notDebuggable
    }
}
#endif
