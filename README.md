<p align="center">
  <a href="https://trywink.dev/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/demo-dark.gif">
      <img src="docs/assets/demo-light.gif" width="416" alt="Circle the Book a guide button, ask the agent to make it pink and full width, then see the updated screen.">
    </picture>
  </a>
</p>

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/title-dark.svg">
    <img src="docs/assets/title-light.svg" width="226" alt="Wink SDK">
  </picture>
</h1>
<p align="center">
  Talk to your coding agent in your app.<br>
  Circle a bug or send a voice note. See the reply on the same screen.
</p>

<p align="center">
  <a href="docs/INSTALLATION.md#ios"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/ios-dark.svg"><img src="docs/assets/ios.svg" alt="iOS" height="26"></picture></a>
  <a href="docs/INSTALLATION.md#mac-catalyst"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/mac-catalyst-dark.svg"><img src="docs/assets/mac-catalyst.svg" alt="Mac Catalyst" height="26"></picture></a>
  <a href="docs/INSTALLATION.md#web"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/web-dark.svg"><img src="docs/assets/web.svg" alt="Web" height="26"></picture></a>
  <a href="docs/INSTALLATION.md#android"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/android-dark.svg"><img src="docs/assets/android.svg" alt="Android" height="26"></picture></a>
  <a href="docs/INSTALLATION.md#unity"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/unity-dark.svg"><img src="docs/assets/unity.svg" alt="Unity" height="26"></picture></a>
  <a href="docs/INSTALLATION.md#unreal-engine"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/unreal-dark.svg"><img src="docs/assets/unreal.svg" alt="Unreal Engine" height="26"></picture></a>
</p>
<p align="center">
  <a href="https://trywink.dev/#download">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/download-dark.svg">
      <img src="docs/assets/download-light.svg" width="232" alt="Download Wink for Mac">
    </picture>
  </a><br>
  <sub>macOS 26 or later</sub>
</p>

## Add Wink to your project

<img src="docs/assets/step-1.svg" alt="1." align="absmiddle"> &nbsp;**Set up your Mac**

[Download Wink for Mac](https://github.com/trywink/wink-sdk/releases/latest/download/wink-installer.dmg), move it to Applications, sign in and choose your project folder and coding agent.

<img src="docs/assets/step-2.svg" alt="2." align="absmiddle"> &nbsp;**Give your agent this prompt**

Open your project and paste this into your agent’s chat.

```text
Add Wink to this project. Follow
https://agents.trywink.dev
```

<details>
<summary>🛠️ Install Wink manually?</summary>

### iOS and Mac Catalyst

In Xcode, choose **File → Add Package Dependencies** and paste this URL.

```text
https://github.com/trywink/wink-sdk.git
```

Choose **Up to Next Major Version** with the [latest stable tag](https://github.com/trywink/wink-sdk/releases/latest) as the minimum. Add **Wink** to your app target and run **Debug** on iOS 26+. For Mac Catalyst, sign with your team and run on macOS 26+.

[<img src="docs/assets/guide.svg" width="18" align="absmiddle" alt=""> Full iOS installation guide](docs/INSTALLATION.md#ios) · [<img src="docs/assets/guide.svg" width="18" align="absmiddle" alt=""> Mac Catalyst guide](docs/INSTALLATION.md#mac-catalyst) · [TestFlight](docs/TESTFLIGHT.md)

### Web

With **Vite**, run `npm install -D @trywink/vite@latest` and add `wink()` to your plugins in `vite.config.js` or `vite.config.ts`.

```js
import wink from '@trywink/vite'

export default { plugins: [wink()] }
```

For **plain HTML**, download [`wink-script-vX.Y.Z.zip`](https://github.com/trywink/wink-sdk/releases/latest), [copy the Wink folder](docs/INSTALLATION.md#any-other-site) into your public directory, and include this tag only in development.

```html
<script src="/wink/wink.js"></script>
```

[<img src="docs/assets/guide.svg" width="18" align="absmiddle" alt=""> Full Web installation guide](docs/INSTALLATION.md#web) · [Vite](docs/INSTALLATION.md#vite) · [Next.js](docs/INSTALLATION.md#nextjs) · [HTML and other sites](docs/INSTALLATION.md#any-other-site)

### Android

Extract [`wink-android-vX.Y.Z.zip`](https://github.com/trywink/wink-sdk/releases/latest) into `vendor/wink` to create `vendor/wink/maven` beside `settings.gradle.kts`. Add the [two Gradle repositories](docs/INSTALLATION.md#android), then use the ZIP version for `X.Y.Z` in your app’s `dependencies` block.

```kotlin
debugImplementation("dev.trywink:wink:X.Y.Z-development")
```

Run **Debug** on an ARM64 device. Wink adds the button automatically.

[<img src="docs/assets/guide.svg" width="18" align="absmiddle" alt=""> Full Android installation guide](docs/INSTALLATION.md#android)

### Unity

Download [`wink-unity-vX.Y.Z.tgz`](https://github.com/trywink/wink-sdk/releases/latest) or [`wink-unity-webgl-vX.Y.Z.tgz`](https://github.com/trywink/wink-sdk/releases/latest). In **Package Manager → + → Add package from tarball**, select the downloaded `.tgz` and enter **Play Mode**.

[<img src="docs/assets/guide.svg" width="18" align="absmiddle" alt=""> Full Unity installation guide](docs/INSTALLATION.md#unity)

### Unreal Engine

Extract the [`wink-unreal-vX.Y.Z.zip`](https://github.com/trywink/wink-sdk/releases/latest) into your project’s `Plugins/` folder. Add the [development plugin entry](docs/INSTALLATION.md#unreal-engine) to your `.uproject`, rebuild **Development Editor** and press **Play**.

[<img src="docs/assets/guide.svg" width="18" align="absmiddle" alt=""> Full Unreal Engine installation guide](docs/INSTALLATION.md#unreal-engine)

---

</details>

<img src="docs/assets/step-3.svg" alt="3." align="absmiddle"> &nbsp;**Pair your device**

- **On your Mac**, open your project’s channel in Wink and choose **Add device**.
- **On your device**, open Wink in your development build, choose **Wink Cloud** and enter the six-digit code.
- **On both screens**, compare the eight-digit numbers. Confirm only if they match.

## How does it work?

![The SDK encrypts tasks and attachments. Wink Cloud relays them to the coding agent on your computer and carries replies back. Both sides connect out over HTTPS and secure WebSockets, so your router needs no open inbound ports.](docs/assets/how-wink-works.svg)

Tasks are encrypted between your app and your computer, so Wink Cloud delivers them without being able to read them. It also sets the limits for text, recordings and attachments.

People without employees and nonprofits can use [a server of their own](docs/INSTALLATION.md#a-server-of-your-own) in place of Wink Cloud.

## Documentation

- [Installation](docs/INSTALLATION.md) and requirements for all platforms
- [Wink on the web](docs/WEB.md): several projects at one address, security policies and frames
- [Guide for coding agents](AGENTS.md): how to add Wink to a project, and where everything is
- [SwiftUI](docs/SwiftUI.md) and [TestFlight](docs/TESTFLIGHT.md)
- [Web packages and tests](web/README.md)
- [Protocol](docs/PROTOCOL.md) between the SDK, Wink Cloud and your computer

## License

Please don't publish copies of Wink or build a competing product from it. Help us improve this one instead: [contributions](CONTRIBUTING.md) are welcome. This is a summary, and the [license](LICENSE.md) has the exact terms.

### Who can use Wink?

| Who | License |
|:---:|---|
| <img src="docs/assets/license-developer.svg" width="64" alt=""><br>**Individuals** | Free for people working without employees, including professional use. |
| <img src="docs/assets/license-community.svg" width="64" alt=""><br>**Noncommercial organizations** | Free for your own activities, including education, research and public service. |
| <img src="docs/assets/license-company.svg" width="64" alt=""><br>**Companies** | Try Wink with your team for 15 days. [Customize your plan](https://trywink.dev/plans/#custom) or [let’s talk about what you need](mailto:hola@trywink.dev). |

> [!IMPORTANT]
> The 15-day trial starts at first use and covers internal evaluation. After that, companies need a commercial license. [Paid Wink Cloud plans](https://trywink.dev/plans/) include one for the plan holder while active. Self-hosting requires written permission for companies.
