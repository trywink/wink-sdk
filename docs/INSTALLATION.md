# Install Wink SDK

## Quick start

1. [Set up your Mac](#set-up-your-mac) and choose a channel for your project.
2. Add Wink to your **development build**. Choose [iOS](#ios), [Mac Catalyst](#mac-catalyst),
   [Web](#web), [Android](#android), [Unity](#unity) or [Unreal Engine](#unreal-engine).
3. In a build with Wink Cloud enabled, tap the floating button to [pair your device](#pair-your-device) and [send your first task](#your-first-task).

If you work at a company, read the [license](../LICENSE.md) before you start. Companies can try Wink for 15 days.
After that, you’ll need a commercial license. Contact [hola@trywink.dev](mailto:hola@trywink.dev).

## Choose a release

Open the [latest stable release](https://github.com/trywink/wink-sdk/releases/latest). Use its tag in place of `X.Y.Z` throughout this guide.
Download the matching files under **Assets** and check them against `SHA256SUMS`. For an existing project, keep the version in its lockfile until you choose to upgrade.

## Set up your Mac

1. On macOS 26 or later, go to [Wink for Mac](https://trywink.dev/#download) and choose **Download Wink**
   for the latest installer. For a specific version, see [releases](https://github.com/trywink/wink-sdk/releases).
2. Open [`wink-installer.dmg`](https://github.com/trywink/wink-sdk/releases/latest/download/wink-installer.dmg), drag **Wink** to **Applications** and open it.
3. Follow the setup assistant. Sign in, choose your project folder and coding agent, then create or select a channel.

Wink Cloud is the default. You only need to set a server address if you use [a server of your own](#a-server-of-your-own).

## iOS

Use **Xcode 26.6 or later**. Your app can support iOS 17 and later. Wink needs CryptoKit from iOS 26,
so the button appears on any iPhone or iPad running iOS 26 or later. On older versions your app runs as usual with Wink off.

1. In Xcode, choose **File → Add Package Dependencies** and paste `https://github.com/trywink/wink-sdk.git`.
2. Choose **Up to Next Major Version** with the [latest stable tag](https://github.com/trywink/wink-sdk/releases/latest) as the minimum. SwiftPM downloads and verifies `wink-spm-vX.Y.Z.zip` automatically. The same XCFramework covers iOS, the simulator and Mac Catalyst.
3. Link only the **Wink** product in your development or [TestFlight target](TESTFLIGHT.md). Keep it out of the App Store target.
4. For voice notes, add `NSMicrophoneUsageDescription` in the target’s Info settings. Explain how your app uses the microphone.

Run **Debug** from Xcode on iOS 26 or later. The loader adds the floating button when the app becomes active.
You can [pair your device](#pair-your-device) without changing your views.

- For the **simulator**, use a Mac with Apple silicon. Published releases omit the Intel simulator build.
- On an **iPhone**, sign the app with a development profile and install it from Xcode over Wi-Fi or by cable.
  Wink stays off in Release builds outside TestFlight.
- For **TestFlight**, set `WinkEnableTestFlight` to Boolean **YES**. See [TestFlight and the App Store](#testflight-and-the-app-store).

### Update Wink with SwiftPM

For a `Package.swift` project, use a version range. For example, with 0.1.0 as the minimum:

```swift
.package(url: "https://github.com/trywink/wink-sdk.git", from: "0.1.0")
```

A fresh resolution selects the newest eligible release below 1.0.0. While Wink is at 0.x, minor releases can include breaking changes.
An app’s `Package.resolved` keeps builds reproducible. To update, choose **File → Packages → Update to Latest Package Versions** in Xcode.
For a Swift package, run `swift package update wink-sdk`. To automate updates, schedule that command in the consuming project’s CI,
test the change and submit the updated lockfile for review.

### If the button is missing

Look for `Wink did not start:` in the log. Wink reports the cause once per launch.

- **From Xcode**, open the debug console.
- **For other installs, including TestFlight**, connect the device to your Mac and open **Console**.
  Select the device, press **Start** and filter by `dev.trywink.sdk` before opening the app.

Wink logs nothing in App Store builds. In other builds, if the line is missing, check whether you’ve [hidden Wink](#hide-wink).

### Tell your agent which screen is open

This optional call tells your agent you’re on the checkout screen. See the [SwiftUI example](SwiftUI.md#share-screen-context).

```swift
import Wink

@MainActor func showCheckout() {
    Wink.screen(metadata: ["screen": "Checkout"])
}
```

### Mac Catalyst

If you’ve [added Wink to your iPad app](#ios), the same package works on Mac Catalyst.
Run **Debug** from Xcode on macOS 26 or later. Wink stays off in every other Mac build, including TestFlight.

In the target’s **Signing & Capabilities**, check two settings.

- **Sign with your team** so Wink can save pairing keys in the keychain. With **Sign to Run Locally**,
  the button appears but pairing fails because the app lacks keychain access.
- If you use **App Sandbox**, enable **Outgoing Connections (Client)** and, for voice notes, **Audio Input**.

Right-click the Wink button to open **Connections** and [pair your Mac](#pair-your-device).
Wink follows your active window and any sheets you open over it.
Captures leave out the macOS title bar. The first time you record the screen or a voice note, macOS asks for permission.

| Shortcut | Action |
|---|---|
| Esc | Close the frontmost item, one at a time |
| ⌘↩ | Send your message |
| ← and → | Go to the previous or next conversation when the text field is empty |
| ↩ or Space | Capture the whole window when Wink asks you to select an area |
| ⌥⇧W | [Hide or show Wink](#hide-wink) |

### TestFlight and the App Store

Give TestFlight its own target and scheme to keep Wink out of the App Store build.
[If your app has a single target](#if-your-app-has-a-single-target), exclude Wink from Release.

1. Duplicate the app target in Xcode and give the copy its own scheme, for example **MyApp Beta**.
2. Link **Wink** in the beta target only.
3. In the beta target’s Info settings, set `WinkEnableTestFlight` to **Boolean YES**. A string or number leaves Wink off.
4. Archive the beta scheme for TestFlight and the original scheme for the App Store.

| Build | Does Wink start? |
|---|---|
| Debug in the simulator | Yes |
| Debug from Xcode on an iPhone | Yes, with a development profile |
| Release on an iPhone outside TestFlight | No |
| Debug from Xcode on a Mac with Mac Catalyst | Yes |
| Any other Mac build, including TestFlight | No |
| TestFlight on iOS | Only with `WinkEnableTestFlight` set to **Boolean YES** |
| App Store | Never |

#### If your app has a single target

You can keep one target and use **Debug**, **Beta** and **Release** configurations. Link **Wink** to the target.

1. For **Release** only, set **Excluded Source File Names** (`EXCLUDED_SOURCE_FILE_NAMES`) to `Wink*` in Build Settings.
   This can also exclude your own files that start with `Wink`.
2. Give **Beta** its own Info.plist using **Info.plist File** (`INFOPLIST_FILE`). Set `WinkEnableTestFlight` to **Boolean YES** there.
3. Define `BETA` in the Beta configuration’s **Active Compilation Conditions**.
   Wrap `import Wink` and every call to Wink in `#if DEBUG || BETA`.
4. Archive **Beta** for TestFlight and **Release** for the App Store.

**Check the Release archive before you submit it**, especially with a prebuilt package.
Look for Wink in the link map, embedded frameworks and resource bundles.
As an extra check, run this inside the archived `.app`. It should print nothing.

```sh
find . -name "*Wink*"; grep -rl trywink .
```

A filename and text search can miss statically linked code. If you can’t verify that the SDK is absent,
use a separate development target and remove the Wink dependency from the App Store target.

See [Enable Wink for TestFlight](TESTFLIGHT.md) for the checks Wink makes at launch.

### Privacy manifest

Xcode includes Wink’s [privacy manifest](../ios/Sources/Wink/PrivacyInfo.xcprivacy) in the privacy report
of any app that links the SDK. It declares no tracking. All six types below are linked to the user and used for app functionality.

| Data type | What it covers |
|---|---|
| Other User Content | Messages and the name the user gives the device |
| Photos or Videos | Screenshots and screen recordings |
| Audio Data | Voice notes and audio in screen recordings |
| Device ID | An identifier Wink creates for each installation |
| Other Usage Data | Message times, whether a message includes media and the device’s last connection time |
| Other Diagnostic Data | Device model, system version, locale, screen size and app version |

Wink encrypts development tasks between your app and your computer. Neither Wink Cloud nor the people who run it
can read their contents. Wink Cloud keeps only what it needs to deliver tasks and count usage.
Nothing is sold or used for advertising.

Apple asks for this declaration because the content reaches your computer. The manifest covers only the SDK.
Before you answer the privacy questions in App Store Connect, check what your app sends.

- **App Store build.** Your answers cover the app and its SDKs. If this target doesn’t link Wink, Wink adds nothing to that build.
- **Screen context.** Values you pass to `Wink.screen(metadata:)` travel with each task.
  Declare any values that identify a person or fall outside the table above.
- **Screenshots and recordings.** These can include anything on screen. Tell testers where captures go
  and that your agent may process them with an online model.

See Apple’s [App privacy details](https://developer.apple.com/app-store/app-privacy-details/)
for the data types. You’re responsible for your answers and for keeping them up to date.

## Web

Use [Vite](#vite), [Next.js](#nextjs) with either router, or [one script tag](#any-other-site)
for plain HTML, Rails, Django, WordPress and other sites.

Serve your development page on `localhost` or over HTTPS. You choose the channel when you [pair the page](#pair-your-device),
so leave channel names, keys and server addresses out of your code.
Before you connect, check [which pages to pair](#which-pages-to-pair).

The commands below install the latest npm packages. To match a specific [GitHub release](https://github.com/trywink/wink-sdk/releases/latest), download
`wink-vite-vX.Y.Z.tgz`, `wink-next-vX.Y.Z.tgz` or the standalone runtime `wink-web-vX.Y.Z.tgz`.
Install the downloaded file with `npm install -D ./wink-vite-vX.Y.Z.tgz`, substituting your filename. Each adapter includes the runtime.

### Vite

```sh
npm install -D @trywink/vite@latest
```

Add `wink()` alongside your existing plugins in `vite.config.js` or `vite.config.ts`.

```js
import wink from '@trywink/vite'

export default { plugins: [wink()] }
```

Run your development server to see the button. Wink stays out of production builds and previews.
See the [Vite example](../web/examples/vite).

**Does your framework generate its own HTML?** With SvelteKit, Nuxt, Astro and similar frameworks,
Vite can’t insert the tag for you. Keep the plugin, placing it under `vite` in the Nuxt or Astro config.
Add this tag to the page’s head **only in development**.

```html
<script defer src="/__wink/wink.js"></script>
```

If Vite 5 reports that the package is ESM only, rename your config to `vite.config.mjs`
or, for TypeScript, `vite.config.mts`.

### Next.js

**1. Install the adapter.** Include development dependencies when you build.

```sh
npm install -D @trywink/next@latest
```

In `next.config.mjs`, add `'@trywink/next'` to `serverExternalPackages` so Next.js can read the packaged assets.
Keep your existing settings.

```js
export default { serverExternalPackages: ['@trywink/next'] }
```

**2. Add one route for the SDK files.** Choose the example for your router.
For TypeScript, use a `.ts` extension and add parameter types.

[App Router example](../web/examples/next-app) · `app/api/wink/[...asset]/route.js`

```js
export async function GET(request) {
  if (process.env.NODE_ENV !== 'development') return new Response(null, { status: 404 })
  const { wink } = await import('@trywink/next')
  return wink()(request)
}
```

[Pages Router example](../web/examples/next-pages) · `pages/api/wink/[...asset].js`

```js
export default async function handler(req, res) {
  if (process.env.NODE_ENV !== 'development') return res.status(404).end()
  const { winkPages } = await import('@trywink/next')
  return winkPages()(req, res)
}
```

Keep the development check. In production the route returns 404 before loading the adapter,
so you can prune development dependencies after the build and before starting the server.

**3. Load Wink once.** Import `Script` from `next/script`. Render it in the root layout’s body
or in the Pages Router app component.

```jsx
{process.env.NODE_ENV === 'development' && <Script src="/api/wink/wink.js" />}
```

If your site uses a `basePath`, include it in the URL, for example `/shop/api/wink/wink.js`.

**Exporting a static site?** App Router can’t build this route with `output: 'export'`.
Name the file `route.dev.js` and let Next.js see it only in development.

```js
const isDevelopment = process.env.NODE_ENV === 'development'

export default {
  serverExternalPackages: ['@trywink/next'],
  output: isDevelopment ? undefined : 'export',
  pageExtensions: [...(isDevelopment ? ['dev.js', 'dev.ts'] : []), 'js', 'jsx', 'ts', 'tsx'],
}
```

### Any other site

You need one folder and one script tag. Your site can serve the files without Node or a framework.

1. Download and unzip `wink-script-vX.Y.Z.zip` from the [latest release](https://github.com/trywink/wink-sdk/releases/latest)
   or [build the folder locally](#build-the-folder-locally).
2. Copy the entire `wink` folder into your static files directory, usually `public/`.
   For plain HTML or PHP, put it next to the page.
3. In development only, add this line before `</body>` in the page or your shared layout.

   ```html
   <script src="/wink/wink.js"></script>
   ```

4. Open your site at `localhost` and look for the Wink button.

For plain HTML, run `python3 -m http.server` in the page’s folder and open `http://localhost:8000`.
Double-clicking an HTML file won’t load Wink. See the [plain HTML example](../web/examples/html).

**When you publish**, leave out the tag. If you accidentally include it, the default tag starts Wink only on
`localhost` and equivalent local addresses. Elsewhere it shows nothing and explains why in the browser console.
For a test server, [add its address to the tag](WEB.md#options-of-the-script-tag).

#### Where to put the files

- **Rails, Laravel and Angular** use `public/wink` and the same tag as above.
- **Django** uses `static/wink` in your app. Load the script with `<script src="{% static 'wink/wink.js' %}"></script>`.
- **WordPress** uses `wink` in your theme. In a function on `wp_enqueue_scripts`, add
  `wp_enqueue_script('wink', get_theme_file_uri('wink/wink.js'));`.

#### Build the folder locally

If there’s no packaged release yet, clone this repository. From its root, run these commands with Bash,
Node.js 24, npm and zip installed. They build and test a local development archive without publishing anything.

```sh
bash scripts/release/web.sh 0.0.0 "$PWD/.build/web"
unzip .build/web/wink-script-v0.0.0.zip -d .build/web
```

Copy `.build/web/wink` into your static files directory.

#### If the web button is missing

Check the browser console for a line starting with `Wink:`. It tells you what went wrong.
If there’s no message, open `/wink/wink.js` in your browser. If the file is missing, update the tag to point to
the folder you copied. If it loads, check whether you’ve [hidden Wink](#hide-wink).

### Which pages to pair

**Pair only your own development pages.** The browser gives every script at the same origin access to the same keys.
Wink can’t tell those scripts apart. Any of them can read captures and conversations, send tasks to your computer
and answer your agent’s requests for permission.

Remove analytics, ads, chat widgets and any other scripts you don’t control. Browser extensions that can read the page
have the same access. Take particular care if your agent can act without asking permission.

If you no longer trust a paired page, unpair it from your Wink account or on your computer.

### More about the web

See [Wink on the web](WEB.md) for [several projects at one address](WEB.md#several-projects-at-one-address),
[Content Security Policy](WEB.md#pages-with-a-content-security-policy), [frames](WEB.md#pages-inside-a-frame)
and [what the browser asks when you record](WEB.md#recording-on-a-computer).

## Android

**Preview.** Use `minSdk` 28 or later and `compileSdk` 36 or later.
To pair and send tasks, use an ARM64 device. The connected build uses Wink Transfer for `arm64-v8a`.

**1. Add the repositories.** Download
[`wink-android-vX.Y.Z.zip`](https://github.com/trywink/wink-sdk/releases/latest)
and extract its `maven` folder into `vendor/wink`. You should see `vendor/wink/maven` beside `settings.gradle.kts`.

In `dependencyResolutionManagement.repositories`, keep Google and Maven Central.
Add these two repositories for Wink and Wink Transfer. Use the Transfer version pinned in the downloaded development POM (shown here as `0.1.6`).

```kotlin
exclusiveContent {
    forRepository { maven { url = uri("vendor/wink/maven") } }
    filter { includeModule("dev.trywink", "wink") }
}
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

**2. Add Wink to Debug.** Put this line in your app module’s `dependencies` block. Keep Wink out of release builds.

```kotlin
debugImplementation("dev.trywink:wink:X.Y.Z-development")
```

For a local preview without pairing or delivery, use version `X.Y.Z` instead.

**3. Run Debug.** Tap the floating button to [pair your device](#pair-your-device).
You can leave your Activity and Application unchanged.

For voice notes, request microphone permission in your app and supply mono PCM audio at 16 kHz
with `Wink.voiceSource(source)`. See the [Android development guide](../android/development/README.md)
for the callback and offline builds.

## Unity

**Preview.** Use Unity 2022.3 or later.

Download [`wink-unity-vX.Y.Z.tgz`](https://github.com/trywink/wink-sdk/releases/latest) for desktop or follow the [WebGL setup](#unity-webgl). Install only one package at a time.
In **Window → Package Manager → + → Add package from tarball**, select the downloaded `.tgz`.
Enter **Play Mode** to try a local draft in the Game view without changing your scene.

The desktop package includes the development client for Apple silicon running macOS 26 or later.
For a standalone player, enable **Development Build**. If you work [from source](#game-client-for-macos),
use **Add package from disk** with `unity/package.json` instead.

In either connected build, call `Open` on the main thread after the scene loads, for example in `Start()`.
If your script uses an assembly definition, add a reference to `TryWink.Unity`.
Keep the guard so release builds compile without Wink.

```csharp
#if UNITY_EDITOR || DEVELOPMENT_BUILD
TryWink.Wink.Open();
#endif
```

Open **Connections** in the floating panel to [pair your device](#pair-your-device).

### Unity WebGL

1. Download [`wink-unity-webgl-vX.Y.Z.tgz`](https://github.com/trywink/wink-sdk/releases/latest) and select its `.tgz` in **Package Manager → + → Add package from tarball**.
   This variant includes the browser transport and compression worker. To build it from source, see the [Unity guide](../unity/README.md#webgl-development-player).
2. Enable **Development Build**. Use the [guarded call above](#unity) to connect.
3. Serve the full build over HTTPS or `localhost`. Keep `StreamingAssets/Wink/` in the build for attachment compression.

See the [Unity guide](../unity/README.md) for recording, browser permissions and build settings.

## Unreal Engine

**Preview.** Use a desktop C++ project. You can try a local draft without the macOS game client.

**1. Add the plugin.** Close the editor. Extract the [`wink-unreal-vX.Y.Z.zip`](https://github.com/trywink/wink-sdk/releases/latest) into your project’s `Plugins/` directory.
Check that `Plugins/Wink/Wink.uplugin` exists. From source, copy `unreal/Wink` there instead.

Add this entry to the existing `Plugins` array in your `.uproject`.
Keep the target filters so Test and Shipping builds exclude Wink.

```json
{
  "Name": "Wink",
  "Enabled": true,
  "PlatformAllowList": ["Win64", "Mac", "Linux"],
  "TargetAllowList": ["Editor", "Game", "Client"],
  "TargetConfigurationAllowList": ["Debug", "DebugGame", "Development"]
}
```

**2. To send tasks**, use Apple silicon with macOS 26 or later. The ZIP includes the development client.
Leave `LoopbackPort` unset. Only [source builds](#game-client-for-macos) need a separate library build.

**3. Try it in the editor.** Regenerate project files, build **Development Editor** and press **Play**.
Use one game viewport with pointer input enabled. With the Mac client installed, you can [pair your game](#pair-your-device).

If a packaged game looks softer than the editor on a Retina display, check **Allow High DPI in Game Mode**
and the Mac game’s `NSHighResolutionCapable` setting.
See [Retina rendering in a Mac game](../unreal/README.md#check-retina-rendering-in-a-mac-game).

## Game client for macOS

The Unity desktop and Unreal downloads include the same Apple silicon library. Skip this step when using those packages.
For a source checkout on macOS 26 or later, build the [native client](../scripts/engine-client/README.md) in a new directory.

```sh
scripts/engine-client/build.sh client /path/to/new/build
```

In Unity, import `libWinkClient.dylib` as a native plug-in for the Mac editor and development players.
In Unreal, copy it to `Plugins/Wink/Binaries/Mac/libWinkClient.dylib` before building.

Use `libWinkClient.dylib` only in development. Before you distribute the game, check the shipping bundle for Wink files.

For voice, the host app must provide `NSMicrophoneUsageDescription` and obtain microphone permission.
Each video starts with the microphone off.

## A server of your own

If you use Wink Cloud, the default, you can skip this section.

People without employees and nonprofit organizations may run their own server for their own use and applications.
Companies need our written agreement, including when someone else runs the server for them.
See section 3.6 of the [license](../LICENSE.md) for the exact terms.

Your server must follow the [protocol](PROTOCOL.md). Use its public HTTPS origin without a path or trailing slash.

- On **iOS**, set `WinkCloudURL` in the target’s Info settings.
- With **Vite and Next.js**, set the `WINK_CLOUD_URL` environment variable or the `cloud` option.
- With a **script tag**, set `data-cloud` on the tag.

[Pair each device again](#pair-your-device) after changing the address.

## Pair your device

1. **On your Mac**, choose **Add Device…** on the setup assistant’s **Connect your device** screen.
   If you’ve finished setup, open Wink in the menu bar, select your project’s channel and choose **Add device**.
2. **In your app**, open **!** or **Connections**, choose **Wink Cloud** and enter the six-digit code.
3. **On both screens**, compare the eight-digit numbers. Confirm on both only if they match.

Pair once per app installation. On the web, pair each project once per browser profile and origin.

## Your first task

Use test data. Circle a button, take a screenshot and send *“Move this below the total.”*
Open **Inbox** to follow the task and reply to your agent.

**What’s in a web capture?** It can include the full page and URL, even content outside the visible area.
Wink leaves out password and hidden field values, comments, templates and most `<meta>` tags.

**Where does the task go?** Wink keeps drafts and pending messages locally.
The SDK encrypts task content before sending it. Wink Cloud uses channel and device identifiers to route messages
and apply your plan limits.

### Switch channels

**Pairing again clears data from the previous channel, including unsent work.**
If anything is unsent, Wink warns you before you enter the new code.

To move an iOS app or website to another channel or computer, first unpair it on your Mac.
Then [pair it again](#pair-your-device) with the new channel.

## Hide Wink

On iOS, Mac Catalyst and the web, you can hide the button without removing Wink.

- On a **touch screen**, tap three times with three fingers.
- With a **keyboard** on the web or in a Mac app, press ⌥⇧W on a Mac or Alt+Shift+W on another computer.

Repeat the gesture or shortcut to bring the button back. Until then, it stays hidden for that app or site on that device,
even after you close the app or reload the page. Hiding Wink stops any recording and keeps what you’ve recorded.
