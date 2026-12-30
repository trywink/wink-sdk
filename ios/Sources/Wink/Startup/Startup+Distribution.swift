#if os(iOS) && !targetEnvironment(macCatalyst) && canImport(MarketplaceKit)
import MarketplaceKit

@available(iOS 17.4, *)
extension Startup {
    /// Returns where Apple says that this copy of the app came from.
    static func appleDistribution() async -> Distribution {
        classify(try? await AppDistributor.current)
    }

    /// Returns the distribution of a source.
    ///
    /// That of an app installed from Xcode, by cable or by Wi-Fi, is unknown.
    static func classify(_ source: AppDistributor?) -> Distribution {
        switch source {
        case .appStore: .store
        case .testFlight: .testFlight
        case .marketplace, .other, .web, nil: .unknown
        @unknown default: .unknown
        }
    }
}
#endif
