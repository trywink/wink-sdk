# Wink for Android development builds

Use the version in the downloaded ZIP filename for `X.Y.Z` in the Gradle dependency.

Download `wink-android-vX.Y.Z.zip` from the [latest SDK release](https://github.com/trywink/wink-sdk/releases/latest)
or [build both variants from source](../README.md#build-and-verify-the-sdk-from-source).
Extract the archive under `vendor/wink/` beside your Gradle settings. Register `vendor/wink/maven/`
as shown in the [Android guide](../README.md), then configure [Wink Transfer](#media-transfer).
Use the development coordinate in your app:

```kotlin
debugImplementation("dev.trywink:wink:X.Y.Z-development")
```

The private provider starts Wink in the debug application. No custom Application or Activity is needed.
The library contributes INTERNET only to debug, uses the system HTTPS stack for https://cloud.trywink.dev
and protects its local journal with Android Keystore. Opening the app restores local state. Pair from Wink
to connect. Use the debug-specific dependency as shown to keep the provider, resources, classes and
transitive libraries out of the release APK.

## Voice notes and video

Call `Wink.voiceSource(source)` on the main thread to enable voice notes. The host supplies a
`dev.trywink.WinkPcmSource` whose worker callback fills each 1,024-sample block with mono, signed
16-bit PCM at 16 kHz. Return true for a complete block or false to discard the recording. Keep
the callback nonblocking. Call `Wink.voiceSource(null)` to disconnect and release host resources
once any in-flight callback returns. Wink does not open the microphone or request permission.

In Capture or Record, tap the shaded area or choose **Whole screen** for the entire Activity.
Drag to select a region at least 24 dp wide and high. Once the finger moves 10 dp, dragging
back to the start cancels the gesture. A second finger, cancellation or loss of focus also
cancels the selection. Video records only views
drawn by the app's activity. Separate surfaces may be absent. With a voice source installed,
Include audio opts one video into a synchronized AAC track. Each new selection starts muted.
A separate voice note can accompany the video. A source failure discards the recording.
Protected windows are excluded. Pausing discards the local draft. Video is limited to 45 seconds
and voice to just under 60 seconds to allow for AAC padding. Codec support varies by device.

## Media transfer

The debug dependency uses the official Wink Transfer 0.1.6 Android AAR (API 24+, arm64-v8a).
Add this exclusive repository under `dependencyResolutionManagement.repositories` in the
consumer's settings. For offline use, place the verified artifact under
`0.1.6/wink-transfer-android-0.1.6.aar` in the repository named by `winkOfflineProviderRepository`.
The release SHA-256 is `84d80ce80a8823373908133475894f822697c1a1e57273c358cc4451ae3a6a64`.

```kotlin
exclusiveContent {
    forRepository {
        ivy {
            val offline = providers.gradleProperty("winkOfflineProviderRepository").orNull
            url = uri(offline ?: "https://github.com/trywink/wink-transfer/releases/download")
            patternLayout { artifact("[revision]/[artifact]-[revision].[ext]") }
            metadataSources { artifact() }
        }
    }
    filter { includeVersion("dev.trywink", "wink-transfer-android", "0.1.6") }
}
```

A connected computer must recently have advertised support in signed presence. Only smaller
reversible packets are sealed for delivery. Unsupported inputs, MP4 and screenshots with
unsupported color metadata travel unchanged. Temporary plaintext in private app cache is
removed after packing and cleaned on next startup after interruption. A pending packed
upload waits for receiver support before it can resume.
