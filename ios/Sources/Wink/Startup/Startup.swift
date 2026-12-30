import Foundation
import os

/// Whether Wink starts in this copy of the app.
///
/// It never does in the App Store. In TestFlight it needs a key of the app, and in any other place a development build. On a Mac, only a
/// development build starts it.
enum Startup {
    /// Whether this is a debug build of the app.
    ///
    /// The binary release is always optimized, and what loads it sets this.
    #if DEBUG
    @MainActor static var debug = true
    #else
    @MainActor static var debug = false
    #endif

    @MainActor private static var isAllowed = false
    @MainActor private static var hasTold = false

    @MainActor static var enabled: Bool {
        guard #available(iOS 26, *) else { return false }
        #if os(iOS) && targetEnvironment(simulator)
        return debug
        #else
        return isAllowed
        #endif
    }

    /// Finds out whether Wink starts, and says in the console why when it does not.
    @MainActor static func prepare() async {
        var isCurrentSystem = false
        if #available(iOS 26, *) { isCurrentSystem = true }

        #if os(iOS) && targetEnvironment(simulator)
        tell(!isCurrentSystem ? .oldSystem : debug ? nil : .releaseBuild)
        #elseif os(iOS) && !targetEnvironment(macCatalyst) && canImport(MarketplaceKit)
        // Asked before iOS 26 too, as only the store stays silent there.
        var distribution = Distribution.unknown
        if #available(iOS 17.4, *) { distribution = await appleDistribution() }
        let profileFile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision")
        let profile = profileFile.flatMap { try? Data(contentsOf: $0) }

        let reason = reason(
            distribution,
            current: isCurrentSystem,
            info: Bundle.main.infoDictionary ?? [:],
            debug: debug,
            profile: profile
        )
        isAllowed = reason == nil
        tell(reason)
        #elseif targetEnvironment(macCatalyst)
        let reason = macReason(current: isCurrentSystem, debug: debug, isDebuggable: isDebuggable)
        isAllowed = reason == nil
        tell(reason)
        #endif
    }

    /// Writes why Wink did not start, in one line that Xcode and Console show, once each time that the app starts.
    @MainActor static func tell(
        _ reason: Reason?,
        log: (String) -> Void = {
            Logger(subsystem: "dev.trywink.sdk", category: "startup").notice("\($0, privacy: .public)")
        }
    ) {
        guard !hasTold, let text = reason?.text else { return }
        hasTold = true
        log("Wink did not start: " + text)
    }
}
