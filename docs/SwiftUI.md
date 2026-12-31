# Wink in SwiftUI

Wink adds a floating button when your app becomes active. You can keep your existing `App`, `WindowGroup` and views.

1. [Add the released Swift package](INSTALLATION.md#ios) and select the **Wink** product for your development or [TestFlight target](TESTFLIGHT.md). Keep Wink out of the App Store target and its dependencies.
2. For voice notes, add `NSMicrophoneUsageDescription` to the target’s Info settings. Explain how your app uses the microphone.

Wink uses Wink Cloud by default. You don’t need to set a server address.

## Run and pair

Choose where to try Wink.

- On a **Mac with Apple silicon**, run Debug in the simulator with iOS 26 or later.
- On an **iPhone** with iOS 26 or later, run Debug from Xcode with a development profile or open your TestFlight build.
- For **Mac Catalyst**, [sign with your team](INSTALLATION.md#mac-catalyst) and run Debug from Xcode on macOS 26 or later.

Then [pair your app](INSTALLATION.md#pair-your-device).

1. On your Mac, open your project’s channel in Wink and choose **Add device**.
2. In your app, tap the floating Wink button, choose **Wink Cloud** and enter the six-digit code.
3. Compare the eight-digit numbers. Confirm on both screens only if they match.

Send a short task and open **Inbox** to check for a reply.

## Send an annotated screenshot

Choose **Draw**, mark the screen, then tap **Write a message** in the drawing bar or **Chat** in the main menu. Review the screenshot before tapping **Send**. With no marks, Chat opens without taking a screenshot.

Tap outside the card to save it in **Inbox → All → Drafts** and clear the marks. Start drawing again for a separate message. The **×** closes the card without saving or sending it and returns to drawing with the pencil active and your marks intact. **Send** clears the marks after the message enters the queue.

## Share screen context

If your agent needs to know which view is open, call `Wink.screen(metadata:)` when the view appears. Each call replaces the previous metadata. Use screen names and leave out personal data and credentials.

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
