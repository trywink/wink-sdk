# Install Wink SDK

[iOS](#ios) · [Mac Catalyst](#mac-catalyst) · [Web](#web) · [Android](#android) · [Unity](#unity) · [Unreal Engine](#unreal-engine)

## Set up your Mac

1. On macOS 26 or later, open [Wink for Mac](https://trywink.dev/#download) and select **Download Wink** to check for the latest installer. For a specific version, see [releases](https://github.com/trywink/wink-sdk/releases).
2. Open `wink-installer.dmg`, drag **Wink** to **Applications** and open it.
3. Follow the setup assistant and create or select a channel for your project.

Add the SDK to your development build below. Once the floating button appears, [pair your device](#pair-your-device) and [send your first task](#your-first-task).

If you work at a company, read the [license](../LICENSE.md) first. A company may try Wink for 15 days and then needs a commercial license. Contact [hola@trywink.dev](mailto:hola@trywink.dev).

## iOS

Use Xcode 26.6 or later. Your app can support iOS 17 or later. Wink appears on iOS 26 or later, because its encryption needs CryptoKit from that version. On an earlier one your app works as always and Wink stays off.

Every iPhone and iPad that runs those versions works. The simulator needs a Mac with Apple silicon: a published release has no build for the Intel simulator.

Link only the **Wink** product in your app.

1. In Xcode, choose **File → Add Package Dependencies** and enter `https://github.com/trywink/wink-sdk.git`.
2. Choose **Branch** and enter `main` to build from source. When a tagged release is available, you can select its version to use the prebuilt SDK. Add **Wink** to your development or TestFlight app target.
3. For voice notes, add `NSMicrophoneUsageDescription` to the target’s Info settings, with a description of how your app uses the microphone.

Run a Debug build in an iOS 26 or newer simulator on Apple silicon. The loader installs the floating button when the app becomes active. You can leave your views unchanged.

It also starts in a Debug build that Xcode installs on an iPhone running iOS 26 or newer, by cable or Wi-Fi, when the app is signed with a development profile. A Release build on a device stays off.

If the button does not appear, look for a line that starts with `Wink did not start:`. It gives the cause, once per launch. For an app you run from Xcode it is in the debug console. For any other, such as one from TestFlight, connect the device to your Mac, open **Console**, select the device, press **Start** and filter by `dev.trywink.sdk` before you open the app. An App Store app says nothing. If there is no such line, Wink may be [hidden](#hide-wink).

To reach a device through TestFlight, use a dedicated [TestFlight target](TESTFLIGHT.md) with `WinkEnableTestFlight` set to Boolean **YES**. Keep Wink out of your App Store target.

Optional screen context helps your agent identify the current view.

```swift
import Wink

@MainActor func showCheckout() {
    Wink.screen(metadata: ["screen": "Checkout"])
}
```

### Mac Catalyst

An iPad app that also runs on a Mac with Mac Catalyst has Wink there with nothing more to add. It appears on macOS 26 or later, in a Debug build that you run from Xcode. On a Mac it stays off in every other build, TestFlight included.

In the target’s **Signing & Capabilities**:

- **Sign with your team.** Wink keeps the keys of the pairing in the keychain, and macOS gives a keychain only to an app signed by a team. With **Sign to Run Locally** Wink appears and cannot be paired.
- **If the app has the App Sandbox,** allow **Outgoing Connections (Client)**, and **Audio Input** for voice notes.

macOS asks for permission the first time that you record the screen or a voice note.

| Key | What it does |
|---|---|
| Esc | Closes what is in front, one thing at a time |
| ⌘↩ | Sends what you wrote |
| ← and → | Go to the previous and the next conversation, with nothing written |
| ↩ or the space bar | Takes the whole window, when Wink asks for an area |
| ⌥⇧W | [Hides Wink](#hide-wink), or shows it |

A right click on the Wink button opens its connections. If the app has several windows, Wink goes to the one you use, and into the sheets that open over it. The bar at the top of a window belongs to macOS and is not in the captures.

### TestFlight and the App Store

Use a separate target and scheme for TestFlight, so the app you send to the App Store never contains Wink. If your app has a single target, [leave Wink out of its Release configuration](#if-your-app-has-a-single-target) instead.

1. Duplicate your app target in Xcode and give the copy its own scheme, for example **MyApp Beta**.
2. Link **Wink** in the beta target only.
3. In the beta target’s Info settings, add `WinkEnableTestFlight` with type **Boolean** and value **YES**. A string or a number leaves Wink off.
4. Archive the beta scheme for TestFlight and your original scheme for the App Store.

| Build | Does Wink start? |
|---|---|
| Debug in the simulator | Yes |
| Debug from Xcode on an iPhone | Yes, signed with a development profile |
| Release on an iPhone, outside TestFlight | No |
| Debug from Xcode on a Mac, with Mac Catalyst | Yes |
| Any other build on a Mac | No |
| TestFlight | Only with `WinkEnableTestFlight` set to **YES** |
| App Store | Never |

#### If your app has a single target

An app that uses build configurations instead of targets, such as **Debug**, **Beta** and **Release**, can keep its only target. Link **Wink** in it, then:

1. In the target’s build settings, set **Excluded Source File Names** (`EXCLUDED_SOURCE_FILE_NAMES`) to `Wink*` for **Release** only. This pattern can also exclude your own files beginning with `Wink`. Verify the archived app before relying on it, especially when using a prebuilt package.
2. Give **Beta** an Info.plist of its own with `WinkEnableTestFlight`, through its **Info.plist File** setting (`INFOPLIST_FILE`).
3. Put any `import Wink` and the calls that use it inside `#if DEBUG || BETA`, and define `BETA` in that configuration’s **Active Compilation Conditions**.
4. Archive **Beta** for TestFlight and **Release** for the App Store.

Inspect the **Release** archive before you submit it. Check the link map, embedded frameworks and resource bundles for Wink. Inside the archived `.app`, run this additional check. It should print nothing.

```sh
find . -name "*Wink*"; grep -rl trywink .
```

A clean filename and text search alone cannot rule out statically linked code. If you cannot verify that the SDK is absent, use a separate development target and remove the Wink dependency from the App Store target.

See [Enable Wink for TestFlight](TESTFLIGHT.md) for the checks Wink makes at launch.

### Privacy manifest

Wink includes a [privacy manifest](../ios/Sources/Wink/PrivacyInfo.xcprivacy), and Xcode adds it to the privacy report of any app that links the SDK. It declares no tracking. Everything below is marked as linked to the user and used for app functionality.

| In the manifest | What it is |
|---|---|
| Other User Content | The text people write, and the name they give the device |
| Photos or Videos | Captures and screen recordings |
| Audio Data | Voice notes and the sound of recordings |
| Device ID | An identifier Wink makes for each installation |
| Other Usage Data | When messages are sent and whether they carry media, and when the device last connected |
| Other Diagnostic Data | Device model, system version, locale, screen size and app version |

Wink Cloud is a transport layer. Tasks are encrypted between your app and your computer, for development, and neither Wink Cloud nor the people behind it can read their content. It keeps only what it needs to deliver them and count your usage. Nothing is sold or used for advertising.

Apple asks for this declaration because the content reaches your computer, even though Wink cannot read it. The manifest covers the SDK only. Before you answer the privacy questions in App Store Connect, consider:

- **Which app links Wink.** The questions cover your app and the SDKs in it. If your App Store target does not link Wink, the SDK adds nothing to that build.
- **What your app adds.** Values you pass to `Wink.screen(metadata:)` travel with each task. If they identify a person or describe something the table lacks, declare them yourself.
- **What a capture can show.** Captures and recordings include whatever is on the screen. Tell your testers where they go, and that an agent may process them with an online model.

Apple explains each type in [App privacy details](https://developer.apple.com/app-store/app-privacy-details/). The answers are yours to give and to keep up to date.

## Web

Choose [Vite](#vite) for a Vite project or [Next.js](#nextjs) for either Next.js router. For plain HTML, Rails, Django, WordPress and other sites, use [one script tag](#any-other-site).

Serve the page on `localhost` or over HTTPS. Pairing selects the channel, so you can leave channel names, keys and server addresses out of your code.

### Vite

```sh
npm install -D @trywink/vite
```

Add `wink()` alongside your existing plugins in `vite.config.js` or `vite.config.ts`.

```js
import wink from '@trywink/vite'

export default { plugins: [wink()] }
```

Wink appears during development and stays out of production builds and previews. There is a [complete example](../web/examples/vite).

SvelteKit, Nuxt, Astro and other frameworks that write their own HTML give the plugin no page to add Wink to. Add the plugin all the same, under `vite` in the config of Nuxt or Astro, and write this tag in the page’s head, only in development:

```html
<script defer src="/__wink/wink.js"></script>
```

If Vite 5 says that the package is ESM only, rename the config to `vite.config.mjs`, or to `vite.config.mts` in TypeScript.

### Next.js

```sh
npm install -D @trywink/next
```

Add `'@trywink/next'` to `serverExternalPackages` in `next.config.mjs` so Next.js can read the packaged assets. Keep your existing settings.

```js
export default { serverExternalPackages: ['@trywink/next'] }
```

Choose one route for the SDK assets. Install development dependencies for the build. The production route returns 404 before loading the adapter, so you can prune development dependencies before starting the server. In a TypeScript project, name it `.ts` and give its parameters their types.

**App Router** · `app/api/wink/[...asset]/route.js`

```js
export async function GET(request) {
  if (process.env.NODE_ENV !== 'development') return new Response(null, { status: 404 })
  const { wink } = await import('@trywink/next')
  return wink()(request)
}
```

**Pages Router** · `pages/api/wink/[...asset].js`

```js
export default async function handler(req, res) {
  if (process.env.NODE_ENV !== 'development') return res.status(404).end()
  const { winkPages } = await import('@trywink/next')
  return winkPages()(req, res)
}
```

Import `Script` from `next/script`. Render it once in the root layout’s body or in your Pages Router app component.

```jsx
{process.env.NODE_ENV === 'development' && <Script src="/api/wink/wink.js" />}
```

If the site has a `basePath`, write it in the address too: `/shop/api/wink/wink.js`.

An App Router site that you export as files, with `output: 'export'`, cannot build a route like this one. Name it `route.dev.js`, and let Next.js see it only in development:

```js
const isDevelopment = process.env.NODE_ENV === 'development'

export default {
  serverExternalPackages: ['@trywink/next'],
  output: isDevelopment ? undefined : 'export',
  pageExtensions: [...(isDevelopment ? ['dev.js', 'dev.ts'] : []), 'js', 'jsx', 'ts', 'tsx'],
}
```

There is a complete example for the [App Router](../web/examples/next-app) and another for the [Pages Router](../web/examples/next-pages).

### Any other site

Your site needs one folder and one script tag. It can serve the files without Node or a framework.

If there is no packaged release yet, clone this repository and run the following commands at its root with Bash, Node.js 24, npm and zip installed. This builds a local development archive and tests it without publishing anything.

```sh
bash scripts/release/web.sh 0.0.0 "$PWD/.build/web"
unzip .build/web/wink-script-v0.0.0.zip -d .build/web
```

1. Copy the entire `.build/web/wink` folder or the `wink` folder from a [release](https://github.com/trywink/wink-sdk/releases) archive named `wink-script-v*.zip` to your static files directory. That is usually `public/`, or next to the page in plain HTML and PHP.
2. Add this line before `</body>`, in the page or in the layout that all your pages share:

   ```html
   <script src="/wink/wink.js"></script>
   ```

3. Open your site at `localhost`. The Wink button appears.

The line is the same in Rails, Laravel and Angular, with the folder in `public/wink`. Two write it their own way:

| Your site | Where the folder goes | The line |
|---|---|---|
| Django | `static/wink`, in your app | `<script src="{% static 'wink/wink.js' %}"></script>` |
| WordPress | `wink`, in your theme | `wp_enqueue_script('wink', get_theme_file_uri('wink/wink.js'));`, in a function on `wp_enqueue_scripts` |

**If the button does not appear,** the browser’s console says why in a line that starts with `Wink:`. If it says nothing, open `/wink/wink.js` in the browser: when that is not found, the folder is in another place, and the line has to say which. If it is found, Wink may be [hidden](#hide-wink).

**To try it with a page of plain HTML,** run `python3 -m http.server` in its folder and open `http://localhost:8000`. A page opened by double click cannot load Wink. There is a [complete example](../web/examples/html).

**When you publish your site,** leave the line out. If it gets out anyway, Wink starts only at `localhost`, shows nothing at any other address and says so in the console. To use it on a test server, [name its address in the tag](WEB.md#options-of-the-script-tag).

### Which pages to pair

Pair only pages of your own, in development. Every script on a paired page can do what Wink does there: read your captures and conversations, send tasks to your computer and answer what your agent asks before it acts. The browser gives all the scripts of an address the same keys, so Wink cannot tell them apart.

Leave analytics, ads, chat widgets and other scripts you do not control out of those pages. Browser extensions that may read the page can do the same. This matters most when your agent works without asking for permission.

If you no longer trust a page you paired, unpair it from your Wink account or on your computer.

### More about the web

[Wink on the web](WEB.md) has what only some sites need: [several projects at one address](WEB.md#several-projects-at-one-address), [pages with a Content Security Policy](WEB.md#pages-with-a-content-security-policy), [pages inside a frame](WEB.md#pages-inside-a-frame) and [what the browser asks when you record](WEB.md#recording-on-a-computer).

## Android

**Preview.** Use an app with `minSdk` 28 or later and `compileSdk` 36 or later. The connected build uses Wink Transfer for `arm64-v8a`.

1. Download [wink-android-v0.1.0.zip](https://github.com/trywink/wink-sdk/releases/download/0.1.0/wink-android-v0.1.0.zip) and extract its `maven` folder to `vendor/wink/maven` beside `settings.gradle.kts`.
2. In `dependencyResolutionManagement.repositories`, keep Google and Maven Central. Add these two repositories for Wink and Wink Transfer.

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

3. In the app module's `dependencies` block, add the connected development build.

```kotlin
debugImplementation("dev.trywink:wink:0.1.0-development")
```

4. Run Debug and tap the floating button to pair. No changes to your Activity or Application are needed. Keep Wink out of release builds.

For voice notes, request permission in the app and supply mono PCM audio at 16 kHz with `Wink.voiceSource(source)`. See the [Android development guide](../android/development/README.md) for the callback and offline builds. For a local preview without pairing or delivery, use `0.1.0` instead.

## Unity

**Preview.** Requires Unity 2022.3 or later.

1. Open **Window → Package Manager → + → Add package from disk**.
2. Select `unity/package.json` from the SDK. Enter Play Mode to try the button in the Game view. No scene changes are needed for a local draft.
3. For pairing on macOS 26 or later, build the [game client](#game-client-for-macos). Import `libWinkClient.dylib` as a native plug-in for development only. For browser builds, follow the [WebGL steps](#unity-webgl) below.

For either connected build, call `Open` on the main thread after the scene loads, for example in
`Start()`. If your script uses an assembly definition, add a reference to `TryWink.Unity`.
Keep the guard so release builds compile without Wink.

```csharp
#if UNITY_EDITOR || DEVELOPMENT_BUILD
TryWink.Wink.Open();
#endif
```

Open **Connections** in the floating panel to pair.

### Unity WebGL

For a connected WebGL development build, generate the package from the SDK root with Node.js 24.7 or later.

```sh
npm ci --prefix web
node scripts/engine-client/webgl/package.mjs ../wink-unity-webgl
```

Select `../wink-unity-webgl/package.json` in Package Manager. Enable **Development Build** and serve
the full build over HTTPS or localhost. Use the [guarded call above](#unity) to connect.
Keep `StreamingAssets/Wink/` in the build for attachment compression.

See the [Unity guide](../unity/README.md) for recording, browser permissions and build settings.

## Unreal Engine

**Preview.** Requires a desktop C++ project.

1. Close the editor. Copy `unreal/Wink` into your project as `Plugins/Wink`.
2. Add this development-only plugin entry to the existing `Plugins` array in your `.uproject`. Keep the target filters so Test and Shipping builds exclude Wink.

```json
{
  "Name": "Wink",
  "Enabled": true,
  "PlatformAllowList": ["Win64", "Mac", "Linux"],
  "TargetAllowList": ["Editor", "Game", "Client"],
  "TargetConfigurationAllowList": ["Debug", "DebugGame", "Development"]
}
```

3. For pairing on macOS 26 or later, copy the [game client](#game-client-for-macos) library to `Plugins/Wink/Binaries/Mac/libWinkClient.dylib`. Leave `LoopbackPort` unset. Without the library, you can still try a local draft.
4. Regenerate project files, build Development Editor and play in one game viewport with pointer input enabled.

If a packaged Unreal game looks softer than the editor on a Retina display, check both **Allow High DPI in Game Mode** and the Mac game's `NSHighResolutionCapable` setting. See [Retina rendering in a Mac game](../unreal/README.md#check-retina-rendering-in-a-mac-game).

## Game client for macOS

For Unity and Unreal Engine, use macOS 26 or later. From the same SDK checkout, build the [native client](../scripts/engine-client/README.md) into a new folder.

```sh
scripts/engine-client/build.sh client /path/to/new/build
```

Use the resulting `libWinkClient.dylib` only in development. For voice, the host app must provide `NSMicrophoneUsageDescription` and obtain microphone permission. Each movie starts with the microphone off. Check the shipping bundle for Wink files before distribution.

## A server of your own

Skip this section to use Wink Cloud, which is the default.

People without employees and nonprofit organizations may run a server of their own in place of Wink Cloud, for their own use and for their applications. A company may not, directly or through others, without our written agreement. Section 3.6 of the [license](../LICENSE.md) has the exact terms.

The server has to speak the [protocol](PROTOCOL.md). Write its public HTTPS origin, without a path or trailing slash:

| | Where |
|---|---|
| **iOS** | `WinkCloudURL`, in the target’s Info settings |
| **Vite and Next.js** | `WINK_CLOUD_URL`, in the environment, or the `cloud` option |
| **A script tag** | `data-cloud`, in the tag |

Pair each device again after you change the address.

## Pair your device

1. In the Wink setup assistant on your Mac, select **Add Device…** on the **Connect your device** screen. If you’ve finished setup, open Wink in the menu bar, select your project’s channel and choose **Add device**.
2. In your app, open **!** or **Connections**, choose **Wink Cloud** and enter the six digits.
3. Compare the eight digits on both screens. Confirm on both only if they match.

Pair once per app installation or once per project in each browser profile and origin.

## Your first task

Circle a button, take a screenshot and send *“Move this below the total.”* Open **Inbox** to follow the task and reply to your agent.

Use test data. A web capture can include the full page and URL, including content outside the visible area. The values of password and hidden fields, comments, templates and most `<meta>` tags are left out. Wink keeps drafts and pending messages locally. The SDK encrypts task content before transmission. Wink Cloud uses channel and device identifiers to route messages and apply the limits of your plan.

### Switch channels

To move an iOS app or website to another channel or computer, first unpair it on your Mac. Pairing again clears data from the previous channel, including unsent work. If anything is unsent, Wink warns you before you enter the new code.

## Hide Wink

On iOS, Mac Catalyst and the web, you can hide the button without removing Wink.

- **On a touch screen,** tap three times with three fingers.
- **On the web or in an app for Mac, with a keyboard,** press ⌥⇧W on a Mac, or Alt+Shift+W on another computer.

Do the same to bring it back. Until then it stays hidden in that app or site, on that device, even after you close it or reload the page. A recording in progress stops, and what it has is kept.
