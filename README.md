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

## Get started

Open [Wink](https://trywink.dev/) on your Mac, create a channel and add Wink to your development build.

| Platform | [Installation and requirements](docs/INSTALLATION.md) |
|---|---|
| [iOS](docs/INSTALLATION.md#ios) · [Mac Catalyst](docs/INSTALLATION.md#mac-catalyst) | Add the **Wink** Swift package in Xcode and run Debug. |
| [Web](docs/INSTALLATION.md#web) | Use [Vite](docs/INSTALLATION.md#vite), [Next.js](docs/INSTALLATION.md#nextjs) or [a script tag](docs/INSTALLATION.md#any-other-site). |
| [Android](docs/INSTALLATION.md#android) | Download the [Maven ZIP](https://github.com/trywink/wink-sdk/releases/download/0.1.0/wink-android-v0.1.0.zip) and add Wink with `debugImplementation`. |
| [Unity](docs/INSTALLATION.md#unity) | Add `unity/package.json` from disk in Package Manager and enter Play Mode. |
| [Unreal Engine](docs/INSTALLATION.md#unreal-engine) | Copy `unreal/Wink` to `Plugins/Wink`, enable it for development and rebuild the editor. |

Android, Unity and Unreal Engine are in preview. Android pairs directly. For connected games, use the [macOS client](docs/INSTALLATION.md#game-client-for-macos) or [Unity WebGL](docs/INSTALLATION.md#unity-webgl).

> [!IMPORTANT]
> **Using Wink at a company?** Read the [license](LICENSE.md) before you start. A company may try Wink for 15 days and then needs a commercial license. Contact [hola@trywink.dev](mailto:hola@trywink.dev). It may not run Wink on a server of its own without our written agreement.

## Pair your device

1. In Wink on your Mac, open your channel and select **Add device**.
2. In your app, open **!** or **Connections**, choose **Wink Cloud** and enter the six digits.
3. Compare the eight digits on both screens. Confirm on both only if they match.

Circle a button, take a screenshot and send *“Move this below the total.”* Open **Inbox** to follow the task and reply to your agent.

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
