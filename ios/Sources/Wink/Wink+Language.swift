#if os(iOS)
import Foundation

extension Wink {
    /// The language of Wink, whatever those of the app and the device are.
    nonisolated static let locale = Locale(identifier: "en")
    /// Where the user is.
    static var region = Locale.autoupdatingCurrent

    /// Returns the language of Wink with the hours of the user's region.
    static func dateLocale() -> Locale {
        var components = Locale.Components(locale: locale)
        components.region = region.region
        components.hourCycle = region.hourCycle
        return Locale(components: components)
    }
}

// swift-format-ignore: AlwaysUseLowerCamelCase
/// Returns a text of the catalog of Wink, in its language.
func L(_ key: String.LocalizationValue) -> String {
    String(localized: key, bundle: .module, locale: Wink.locale)
}
#endif
