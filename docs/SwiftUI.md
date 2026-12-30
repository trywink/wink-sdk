# Wink in SwiftUI

[Add Wink with Swift Package Manager](INSTALLATION.md#ios) to your development or
[TestFlight target](TESTFLIGHT.md). Select the **Wink** product.

Wink connects through Wink Cloud, with no address to set. If you record voice notes,
add `NSMicrophoneUsageDescription` to the target’s Info settings and explain how your
app uses the microphone.

## Run and pair

1. Run a Debug build in an iOS 26 or newer simulator on Apple silicon or on an iPhone
   running iOS 26 or newer, or open your TestFlight build on that iPhone. With
   [Mac Catalyst](INSTALLATION.md#mac-catalyst), run it on your Mac.
2. On your computer, open Wink, select the project channel and choose **Add device**.
3. In the app, tap the floating Wink button, open **Wink Cloud** and enter the six digits.
4. Both screens show the same number of eight digits. Confirm it on both.
   Send a short task and check **Inbox** for the reply.

Wink starts automatically when the app becomes active. You can keep your existing
`App` and `WindowGroup`. Keep Wink out of the App Store target and its dependencies.

## Share screen context

The overlay works without changes to your views. To tell the agent which screen
is visible, call `Wink.screen(metadata:)` when the screen appears. Each call replaces
the previous metadata. Use screen names and omit personal data and credentials.

```swift
import SwiftUI
#if canImport(Wink)
import Wink
#endif

struct CheckoutView: View {
    var body: some View {
        Text("Checkout")
            .onAppear {
                #if canImport(Wink)
                Wink.screen(metadata: ["screen": "Checkout"])
                #endif
            }
    }
}
```
