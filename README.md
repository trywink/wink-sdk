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
  <a href="docs/INSTALLATION.md#ios"><img src="docs/assets/ios.svg" alt="iOS" height="26"></a>
  <a href="docs/INSTALLATION.md#mac-catalyst"><img src="docs/assets/mac-catalyst.svg" alt="Mac Catalyst" height="26"></a>
  <a href="docs/INSTALLATION.md#web"><img src="docs/assets/web.svg" alt="Web" height="26"></a>
  <a href="docs/INSTALLATION.md#android"><img src="docs/assets/android.svg" alt="Android" height="26"></a>
  <a href="docs/INSTALLATION.md#unity"><img src="docs/assets/unity.svg" alt="Unity" height="26"></a>
  <a href="docs/INSTALLATION.md#unreal-engine"><img src="docs/assets/unreal.svg" alt="Unreal Engine" height="26"></a>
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

Move Wink to Applications, sign in and choose your project folder and coding agent.

<img src="docs/assets/step-2.svg" alt="2." align="absmiddle"> &nbsp;**Give your agent this prompt**

Open your project and paste this into your agent’s chat.

```text
Add Wink to this project. Follow
https://agents.trywink.dev
```

<img src="docs/assets/step-3.svg" alt="3." align="absmiddle"> &nbsp;**Connect your app**

On your Mac, open the project’s channel and choose **Add Device…**. Then [pair your app](docs/INSTALLATION.md#pair-your-device).

<details>
<summary>Quick setup examples</summary>

### iOS and Mac Catalyst

In Xcode, choose **File → Add Package Dependencies** and paste this URL.

```text
https://github.com/trywink/wink-sdk.git
```

Choose `main`, add **Wink** to your app target and run **Debug** on iOS 26+. For Mac Catalyst, sign with your team and run on macOS 26+.

[iOS setup](docs/INSTALLATION.md#ios) · [Mac Catalyst signing](docs/INSTALLATION.md#mac-catalyst) · [TestFlight](docs/TESTFLIGHT.md)

### Web

With **Vite**, run `npm install -D @trywink/vite` and add `wink()` to your plugins in `vite.config.js` or `vite.config.ts`.

```js
import wink from '@trywink/vite'

export default { plugins: [wink()] }
```

For **plain HTML**, [copy the Wink folder](docs/INSTALLATION.md#any-other-site) into your public directory and include this tag only in development.

```html
<script src="/wink/wink.js"></script>
```

[Vite](docs/INSTALLATION.md#vite) · [Next.js](docs/INSTALLATION.md#nextjs) · [HTML and other sites](docs/INSTALLATION.md#any-other-site)

### Android · Preview

Extract [wink-android-v0.1.0.zip](https://github.com/trywink/wink-sdk/releases/download/0.1.0/wink-android-v0.1.0.zip) into `vendor/wink` to create `vendor/wink/maven` beside `settings.gradle.kts`. Add the [two Gradle repositories](docs/INSTALLATION.md#android), then put this in your app’s `dependencies` block.

```kotlin
debugImplementation("dev.trywink:wink:0.1.0-development")
```

Run **Debug** on an ARM64 device. Wink adds the button automatically.

### Unity · Preview

In **Window → Package Manager → + → Add package from disk**, select [`unity/package.json`](unity/package.json). Enter **Play Mode** to try a local draft in the Game view.

To send tasks, follow the [macOS](docs/INSTALLATION.md#unity) or [WebGL](docs/INSTALLATION.md#unity-webgl) setup.

### Unreal Engine · Preview

Copy [`unreal/Wink`](unreal/Wink) to `Plugins/Wink` in your C++ project. Add the [development plugin entry](docs/INSTALLATION.md#unreal-engine) to your `.uproject`, rebuild **Development Editor** and press **Play**.

You can try a local draft right away. To send tasks, add the [macOS game client](docs/INSTALLATION.md#game-client-for-macos).

</details>

[Using Wink at a company?](LICENSE.md) You can try it for 15 days. After that, you need a [commercial license](mailto:hola@trywink.dev).

<details>
<summary>How does it work?</summary>

![The SDK encrypts tasks and attachments. Wink Cloud relays them to the coding agent on your computer and carries replies back. Both sides connect out over HTTPS and secure WebSockets, so your router needs no open inbound ports.](docs/assets/how-wink-works.svg)

Tasks are encrypted between your app and your computer, so Wink Cloud delivers them without being able to read them. It also sets the limits for text, recordings and attachments.

People without employees and nonprofits can use [a server of their own](docs/INSTALLATION.md#a-server-of-your-own) in place of Wink Cloud.

</details>

## Documentation

- [Installation](docs/INSTALLATION.md) and requirements for all platforms
- [Wink on the web](docs/WEB.md): several projects at one address, security policies and frames
- [Guide for coding agents](AGENTS.md): how to add Wink to a project, and where everything is
- [SwiftUI](docs/SwiftUI.md) and [TestFlight](docs/TESTFLIGHT.md)
- [Web packages and tests](web/README.md)
- [Protocol](docs/PROTOCOL.md) between the SDK, Wink Cloud and your computer

## License

<details>
<summary>Who can use Wink?</summary>

Wink's source is available to everyone. What you need depends on who you are:

| You are | You can use Wink |
|---|---|
| **A person without employees** | For free, professionally too, with Wink Cloud's limited free plan or a server of your own |
| **A nonprofit school, a charity or a public institution** | For free, with Wink Cloud's limited free plan or a server of your own |
| **A company** | For 15 days, to try it. Then with a commercial license. Contact [hola@trywink.dev](mailto:hola@trywink.dev) |

If you work at a company, read the [license](LICENSE.md) before you add Wink to a product or use it at work. Organizations and companies can ask us for a price that fits them.

</details>

Please don't publish copies of Wink or build a competing product from it. Help us improve this one instead: [contributions](CONTRIBUTING.md) are welcome. This is a summary, and the [license](LICENSE.md) has the exact terms.
