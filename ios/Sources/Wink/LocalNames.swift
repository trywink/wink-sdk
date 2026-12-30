import Foundation

/// The names of what Wink keeps on the device.
///
/// They are part of what is saved: with others, every installation would lose its pairing.
enum LocalNames {
    /// The folder in the app's `Application Support`, with the queue, the pairing and the drafts.
    static let folder = "Wink"
    /// The service of the device's keys in the keychain.
    static let keychain = "Wink.sealed.1"
    /// The folder of the sealed part being uploaded, beside the other, and the end of the identifier of its background session.
    static let parts = "Wink.sealed-parts.v1"

    /// Where Wink keeps its folders: the app's `Application Support`.
    ///
    /// All the apps of a Mac without a sandbox have the same one, so there it is in a folder with the name of the app.
    static let home: URL = {
        #if targetEnvironment(macCatalyst)
        return URL.applicationSupportDirectory.appendingPathComponent(Bundle.main.bundleIdentifier ?? "app", isDirectory: true)
        #else
        return URL.applicationSupportDirectory
        #endif
    }()
}
