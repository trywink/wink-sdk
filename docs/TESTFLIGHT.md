# Enable Wink for TestFlight

Use a separate beta target. For a [single target](INSTALLATION.md#if-your-app-has-a-single-target), use a Beta configuration and exclude Wink from Release.

## Prepare the beta build

1. [Link the released Wink package](INSTALLATION.md#ios) to the target you use for TestFlight.
2. In the beta target’s Info settings, set `WinkEnableTestFlight` to **Boolean YES**. Check the compiled `Info.plist` for this entry.

   ```xml
   <key>WinkEnableTestFlight</key>
   <true/>
   ```

3. Distribute through TestFlight. Wink needs no separate beta signing key.

Open the build on iOS 26 or later and [pair your device](INSTALLATION.md#pair-your-device) with the six-digit code from your Mac. The setting alone doesn’t pair a device or grant access to Wink Cloud.

## If the button doesn’t appear

- **Check the value.** Only Boolean true works. A missing key, string or number leaves Wink off.
- **Check the platform.** Wink never starts in Mac Catalyst TestFlight builds, even with the key.
- **Check the installation source.** On iOS 26 or later, Wink checks `AppDistributor.current` at every launch and rejects calls until the check finishes.

App Store installs always leave Wink off. Keep Wink out of the App Store build. For third-party installs, unknown sources or lookup errors, only [Debug builds signed with a development profile](INSTALLATION.md#ios) can start Wink.
