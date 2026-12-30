// Added to the binary release.

/// Starts Wink in an app that is a debug build.
///
/// The framework is always optimized, so the loader, compiled with the consuming app,
/// says when that app is a debug build. On a device it is not enough: Startup also asks for a development profile.
@_spi(WinkLoader)
@_cdecl("wink_debug_start")
public func winkDebugStart() {
    Task { @MainActor in
        Startup.debug = true
        winkAutostart()
    }
}
