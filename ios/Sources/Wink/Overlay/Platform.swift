#if os(iOS)
import UIKit

/// What the overlay is used on.
@MainActor
enum Platform {
    /// The app runs in a window of a Mac, with its keyboard and its mouse.
    #if targetEnvironment(macCatalyst)
    static let isMac = true
    #else
    static let isMac = false
    #endif

    /// There is room for a panel beside the bar: on an iPad and on a Mac.
    static let isWide = isMac || UIDevice.current.userInterfaceIdiom == .pad
}
#endif
