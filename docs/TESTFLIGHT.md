# Enable Wink for TestFlight

Link Wink in the beta target, or in the only target of an app that
[leaves Wink out of Release](INSTALLATION.md#if-your-app-has-a-single-target).
Add this entry to the compiled Info.plist of the beta build and distribute the build through TestFlight.

```xml
<key>WinkEnableTestFlight</key>
<true/>
```

Only Boolean true enables the beta. Missing keys, strings and numbers
leave it off. On iOS 26 or later the loader also checks AppDistributor.current
at every launch. App Store installs always stay off. Third-party and
unidentified installs, and lookup errors, stay off too, except a Debug build
signed with a development profile ([installed from Xcode](INSTALLATION.md#ios)).
Calls made before the check completes fail closed.

An app for Mac made with Mac Catalyst never starts Wink in TestFlight, with or without the key.

[Pair the device](INSTALLATION.md#pair-your-device) with the six-digit code from your computer. The opt-in
does not pair a device or give access to Wink Cloud. No beta signing key is needed.
Keep the App Store build free of Wink.
