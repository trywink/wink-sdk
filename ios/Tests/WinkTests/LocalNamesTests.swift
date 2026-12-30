import Foundation
import Testing

@testable import Wink

/// Changing one of these unpairs every installation and loses its queue: they are fixed on purpose.
@Test func theNamesOnTheDeviceAreDefinitive() {
    #expect(LocalNames.folder == "Wink")
    #expect(LocalNames.keychain == "Wink.sealed.1")
    #expect(LocalNames.parts == "Wink.sealed-parts.v1")
    #if os(iOS)
    #expect(RelayPartUploader.directory.lastPathComponent == LocalNames.parts)
    #endif
}

#if os(iOS)
@Test @MainActor func theFolderHasItsDefinitiveName() {
    #expect(Wink.folder.lastPathComponent == LocalNames.folder)
    let home = Wink.folder.deletingLastPathComponent()
    #if targetEnvironment(macCatalyst)
    #expect(home.lastPathComponent == Bundle.main.bundleIdentifier ?? "app", "apps without a sandbox share the folder above")
    #expect(home.deletingLastPathComponent().lastPathComponent == "Application Support")
    #else
    #expect(home.lastPathComponent == "Application Support")
    #endif
}
#endif
