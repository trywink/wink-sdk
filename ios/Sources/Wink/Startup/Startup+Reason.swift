import CoreFoundation
import Foundation

extension Startup {
    /// Where a copy of the app came from.
    enum Distribution { case testFlight, store, unknown }

    /// Why Wink stays off.
    enum Reason: CaseIterable {
        case oldSystem, store, keyMissing, keyNotTrue, releaseBuild, notDevelopment
        /// The same on a Mac.
        case oldMac, releaseBuildOnMac, notDebuggable

        /// The words for the console, or nil in the store, whose users are not the ones to tell.
        var text: String? {
            switch self {
            case .store: nil
            case .oldSystem: "it needs iOS 26 or later."
            case .keyMissing: "this TestFlight build has no WinkEnableTestFlight in its Info.plist."
            case .keyNotTrue: "WinkEnableTestFlight is not Boolean YES in this TestFlight build's Info.plist."
            case .releaseBuild: "Apple does not name this app's source, so it needs a Debug build, and this one is not."
            case .notDevelopment: "Apple does not name this app's source, so it needs a development profile, and it has none."
            case .oldMac: "it needs macOS 26 or later."
            case .releaseBuildOnMac: "on a Mac it needs a Debug build, and this one is not."
            case .notDebuggable: "on a Mac it needs a build that Xcode signed to run, with com.apple.security.get-task-allow."
            }
        }
    }

    /// Returns whether Wink starts, on a system where it can.
    static func allows(_ distribution: Distribution, info: [String: Any], debug: Bool = false, profile: Data? = nil) -> Bool {
        reason(distribution, info: info, debug: debug, profile: profile) == nil
    }

    /// Finds why Wink does not start.
    ///
    /// A copy whose source Apple does not name needs both a debug build and a development profile: either of them alone could be in an
    /// archive that somebody distributes by mistake.
    ///
    /// - Parameters:
    ///   - distribution: Where the copy came from.
    ///   - current: Whether the system is one that Wink runs on.
    ///   - info: The `Info.plist` of the app.
    ///   - debug: Whether it is a debug build.
    ///   - profile: The provisioning profile in the app.
    /// - Returns: The reason, or nil when Wink starts.
    static func reason(
        _ distribution: Distribution,
        current: Bool = true,
        info: [String: Any],
        debug: Bool = false,
        profile: Data? = nil
    ) -> Reason? {
        if distribution == .store { return .store }
        guard current else { return .oldSystem }

        if distribution == .testFlight {
            guard let key = info["WinkEnableTestFlight"] else { return .keyMissing }
            return isTrue(key) ? nil : .keyNotTrue
        }
        guard debug else { return .releaseBuild }
        return isDevelopment(profile) ? nil : .notDevelopment
    }

    /// Returns whether a provisioning profile lets a debugger attach, which only that of development does.
    ///
    /// The profile is a signed envelope with its property list in clear. iOS checked the signature when it installed the app.
    static func isDevelopment(_ profile: Data?) -> Bool {
        guard let profile, let start = profile.range(of: Data("<?xml".utf8)),
            let end = profile.range(of: Data("</plist>".utf8), in: start.lowerBound..<profile.endIndex)
        else { return false }

        let list = profile[start.lowerBound..<end.upperBound]
        let contents = try? PropertyListSerialization.propertyList(from: list, format: nil) as? [String: Any]
        let entitlements = contents?["Entitlements"] as? [String: Any]
        return isTrue(entitlements?["get-task-allow"])
    }

    /// Returns whether a value of a property list is the Boolean `YES`, and not a number or a text.
    private static func isTrue(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return false }
        return number.boolValue
    }
}
