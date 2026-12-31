# Wink for Android · Native development preview

Use the version in the downloaded ZIP filename for `X.Y.Z` in the Gradle dependency.

This local build adds a floating native Android control to a debuggable app. It lets you annotate the current Activity,
review a capture and write a draft. **Nothing is sent.** Connections reports that no computer is linked. Pairing,
recording, voice and delivery are unavailable. Inbox shows saved local drafts. The library requests no permissions. The sample's release APK
excludes Wink. Read the [license](../LICENSE.md) before use.

## Add it to your app

Use an app with `minSdk` 28 or higher and `compileSdk` 36 or higher. Download `wink-android-vX.Y.Z.zip`
from the [latest SDK release](https://github.com/trywink/wink-sdk/releases/latest) and extract it under `vendor/wink/`
beside your Gradle settings. Keep the entire `vendor/wink/maven/` directory, including the AAR, POM and
Gradle module metadata for each variant. To generate it locally, follow the source build below.
Use a fresh project for this preview. It shares the development coordinate of the previous build.

In the existing `dependencyResolutionManagement.repositories` block of your settings file, keep Google Maven
and Maven Central and add this repository.

```kotlin
exclusiveContent {
    forRepository { maven { url = uri("vendor/wink/maven") } }
    filter { includeModule("dev.trywink", "wink") }
}
```

In your app module add the debug dependency and rebuild the Android app.

```kotlin
dependencies {
    debugImplementation("dev.trywink:wink:X.Y.Z")
}
```

The private provider registers callbacks once in the main process. No changes to the host manifest or Application are
needed. An existing call to `Wink.start(this)` from Application.onCreate is safe. Keep all imports in debug sources.
Call `Wink.screen(mapOf("screen" to "Checkout"))` on the main thread to display optional local context in the draft.
Each call replaces the previous map. Use `Wink.screen(emptyMap())` to clear it. Leave out personal data and secrets.

Use `Wink.defaults(mapOf("build" to "lab"))` for context shared by every screen. Both APIs copy their input.
A screen key overrides its default. Replacing the screen map drops keys that are no longer present and restores
the corresponding defaults. An empty defaults map clears the shared context. The preview keeps this context local.
The transport-enabled development SDK snapshots both maps at Send and puts the merged values inside the sealed
task. A retry or interrupted upload keeps the original snapshot. Diagnostic probes omit screen context.
Keep context small so the task fits its encrypted envelope. These calls belong in development-only code.

## Try it in the sample

1. Tap the counter. Drag Wink to the other edge, then tap it to open **Connections**.
2. Choose **Open local tools**. Tap **Draw**, underline the counter and tap Wink again.
3. Choose **Capture** and drag a rectangle at least 24 dp wide and high around the counter. Tap the shaded area
   or choose **Whole screen** to capture the entire Activity. Moving 10 dp or more starts a drag. A drag back to
   the start, a narrow selection, a second finger, cancellation or loss of focus leaves the selector open.
   A rejected capture of a protected screen clears the previous attachment.
4. Review the image and write a draft. Close the panel and select **Write** to resume. **Discard** clears the draft and
   attachment. Android Back closes a panel or folds the bar. **Send** is disabled.

To review a drawing immediately, choose **Chat** on the drawing bar. With strokes present it takes an annotated
capture of the whole Activity. Close the card with **×** to discard it and continue drawing with the same strokes.
Tap outside the card to save it under **Inbox → All → Drafts** and clear the canvas. A new drawing starts a new
message. Opening a saved card keeps its original on disk until you save the changes, discard it
or send it. Only **Send** submits a message on a connected build.

The draft counter uses 280 graphemes and 5000 UTF-8 bytes. Pausing the Activity clears the active editor and strokes.
Cards put away in Inbox survive app restarts in private, backup-excluded app storage. They are scoped to their
channel and reply destination. The unpaired preview keeps a separate local collection. The optional screen map is
process-local and stays set until replaced or cleared by the host. A capture draws only the Activity's content and
the strokes into a bounded bitmap. Wink controls are excluded. Protected windows refuse capture. Separate surfaces
and views requiring hardware rendering may be absent or prevent capture. Review the image before discarding it.

## Build and verify the SDK from source

Use JDK 21, Gradle 9.3.1, Android SDK 36.1 and Build Tools 36.1.0. The native source uses the repository's artwork,
Inter and Space Grotesk subsets and licenses. No browser, JavaScript runtime or Node build is needed.
Run from the repository root with dependencies already cached, including [Wink Transfer](development/README.md#media-transfer).
The build generates `android/maven/` locally. CI checks both variants against a second clean build
before packaging the repository in `wink-android-vX.Y.Z.zip`.

```sh
gradle --offline -p android :wink:packageWink
gradle --offline -p android/development testDebugUnitTest bundleDebugAar generateMetadataFileForWinkPublication generatePomFileForWinkPublication
python3 -IB android/package-maven.py
(cd android && gradle --offline --max-workers=4 :wink:verifyWink :wink:testDebugUnitTest :wink:lintDebug :example:lintDebug :example:assembleDebug :example:assembleRelease :example:assembleDebugAndroidTest)
python3 android/test/test_manifest.py
python3 android/test/verify-apks.py
python3 -IB android/package-maven.py --zip "android/build/wink-android-v$(python3 -IB android/package-maven.py --version).zip"
```

The example instrumentation suite runs on a disposable Android emulator. It checks lifecycle, touch routing,
navigation, local drafts and protected capture. The files under `legacy/`, `bridge/` and the JavaScript tests under
`test/` document the prior implementation. They are outside the native source sets, package and validation path.

## Isolated loopback fixture

The instructions above describe the packaged preview. The separate source fixture uses a synthetic relay and
computer on the same loopback origin. It has no production endpoint. It never uses the host's Wink account.
Build it from the Android directory with the local port assigned to your fixture. Keep that port fixed for a
pairing. This command builds the sample and its instrumentation APK without installing them.

```sh
gradle --offline --max-workers=4 -PwinkLoopback=true -PwinkLoopbackPort="$LAB_PORT" \
    :example:assembleDebug :example:assembleDebugAndroidTest :example:assembleRelease
python3 test/verify-loopback.py
```

The build needs cached Bouncy Castle 1.81 and Gson 2.11.0. The debug example opts in through its own
Application and permits cleartext HTTP only to 127.0.0.1. Port zero disables pairing. The sample's release
variant excludes the client. The fixture disables packaging and publication tasks for the library.

Use the synthetic computer's six-digit code in **Connections** → **Wink Cloud** and compare all eight digits
on both devices. Cancel if they differ. Once linked, send a short instruction or add a PNG capture to it.
Tap the thumbnail to inspect the capture. Open **Inbox** to check for a reply. Tap a task to open its conversation or select a single
option when the computer asks a question. **Retry** reopens the encrypted snapshot and sends only a saved
pending instruction with its original identifier. Before the first upload request, the client stores the
sealed attachment, its key and the instruction text in that protected snapshot. It saves the reservation
identifier and the ETag as they arrive. A retry uses the same reservation and requests a fresh URL only
for a missing part. If the relay already has the object, the client requires successful completion before
submitting the instruction. The protected journal retains the attachment alongside
the signed envelope until the computer confirms success, the instruction is withdrawn or the user moves on.

This fixture supports one part up to 5,000,000 original bytes. A reservation response lost before its
identifier is saved can leave an unused reservation until expiry. An expired reservation or unreadable
snapshot stops delivery. Audio and video checks use synthetic files in JVM tests only.

The fixture keeps one pairing per port and one pending instruction. It stores the identity, encrypted envelope,
latest question and response, and inbox position in app-private storage excluded from backups. Android Keystore
protects the storage key. Pairing codes, invitations and session tokens are excluded from the snapshot.
Use a fresh lab profile to test a new pairing at the same port. The JVM suite exercises protocol
interoperability using an in-memory journal. Verifying persistence and lifecycle behavior on Android requires
running the instrumentation suite on an isolated test device.

For the optional JVM loopback test set `WINK_SYNTHETIC_ROOT` to a disposable directory and
`WINK_SYNTHETIC_PEER` to the canonical path of its prepared `android<number>` session.
The synthetic host must listen on 127.0.0.1.

### Inbox and connections in the local fixture

The inbox lists the active instruction and up to twelve recent results. Use **All**, **To send** or **In progress**
to filter the list. **Edit** replaces a waiting text instruction with the same identifier. **Withdraw** asks the
relay to remove a waiting instruction and does not restore quota. The app saves these requests before sending them.

Once the computer receives the task, press and hold its row to reveal **Edit** and **Cancel**.
Use **Edit** to send a correction. **Cancel** immediately requests cancellation. Both actions refer to the
original task. Reopen **Inbox** to check its final status.
**Send again** creates a fresh instruction after an eligible failure. It refers to the failed identifier and
encrypts any retained attachment again. This new instruction uses additional quota. **Retry** after a connection problem reopens the
saved operation, keeping the previous signed bytes for an instruction whose delivery is uncertain.

Choose **Write** to reply to a question with text, a PNG or both. The reply retains the thread and question
identifiers. The general draft stays separate from the reply, including its capture and strokes. Remove a reply
image with **Remove capture**. A new question discards the previous reply draft. Open the inbox or return to it
to check for updates, including while a question is open. Reply tools are unavailable while a question is being refreshed or a reply is in flight.
Pausing the activity clears the editor. Saved Inbox drafts remain available on their channel until discarded, sent or revoked.

Open **Wink · Connections** from Inbox and choose **Load aliases**. The account name is read-only. Tap the device
name or **Add alias** to edit it. A device alias can contain up to 48 Unicode scalar values after normalization.
Save a blank name to clear it. A concurrent change reloads the current value for review.

For a single-choice question, tapping one option submits that index. Multiple-choice questions keep the
picks in the protected journal until the person taps **Send**. The client joins selected labels in the order
shown with a comma and space and binds one message to the thread and question. It disables another submission
while delivery is pending. The latest resolved question keeps its marked options until the next instruction.

Open **Conversation** on the latest question or successful result to see the original instruction, options,
the last sent message and the answer. **Copy** copies the displayed answer only when tapped. **Reply** focuses
the message field. A follow-up is a message in the original thread, including when it contains a new capture.
The app saves the thread identifier in the protected journal and retains the signed message across retries.
A completed question cannot submit another selection. Only the current conversation supports follow-ups.
The app does not infer a thread ID for tasks restored from older snapshots that do not contain one.

Session limits govern both composers. Text stays intact if the plan changes. The two counters show the
tighter remaining allowance in grapheme clusters or UTF-8 bytes. The local preview starts at 280 and 5000.
The latest conversation retains up to 128 notes and prior message rows within 96,000 UTF-8 bytes.
Refreshing preserves the first visible row and its offset while it is retained, or follows new rows at the end.
The protected journal also keeps up to twelve separate inbox results subject to a total byte budget.

**Check account** explicitly asks the relay to check whether a temporary suspension has ended early.
The protected journal stores the deadline, last session text limits and the completed upload part tags.
Starting the app only restores local state. Retry a saved upload after the block has expired. The client
renews the session before continuing. The laboratory fixture verifies two parts for a synthetic recording,
including a restart before the retry deadline. It does not record real audio or video.

Connections displays the channel and device diagnostic ID. A copy action only accesses the clipboard
when tapped. **Check Wink Cloud** performs an explicit refresh, including recovery after an inactive
account becomes available. A suspended or inactive device keeps the pending operation and its last policy
in the protected journal. The client can renew an expired authenticated request once.
**Test round trip** is enabled only with a recent signed, unattended Echo presence, a usable cloud
connection and no outstanding operation. It sends a single test instruction with a fresh UUID and no
attachments. It compares the authenticated answer with the exact request before reporting success.
Diagnostic checks are separate from regular messages. The journal remembers only recent diagnostic
IDs so that late replies can be identified after a restart. The previous thread and pending retry remain
intact. Connections shows a channel prefix and copies the full channel only on request.

A session refusal with `outdated` shows **Update needed** in Inbox and Connections. The protected
journal keeps the queued instruction and pairing. A deliberate **Check Wink Cloud** action checks
compatibility again before resuming the same task.

The development transport accepts one additional independent text instruction while a root is in
flight. Inbox shows the second instruction separately. Authenticated replies that arrive out of order
are saved before acknowledgment and opened for their own root. After the first root resolves, reopen
the inbox to see the second answer. The journal holds at most 32 buffered envelopes and remains subject to
its byte limit. A third simultaneous instruction and another attachment in the second slot are unavailable.

The offline transport test can send a PNG or MP4 with a separate M4A in one sealed instruction. It
retains both encrypted files and upload checkpoints across interruption. The current combined source limit
is 8,000,000 bytes. The sample does not request microphone access or include a recording workflow.
