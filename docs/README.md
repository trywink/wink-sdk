# Wink SDK guides

[Latest stable downloads and checksums](https://github.com/trywink/wink-sdk/releases/latest) · [Choose a release](INSTALLATION.md#choose-a-release)

[Set up Wink on your Mac](INSTALLATION.md#set-up-your-mac), then choose the platform you’re building for.

<p>
  <a href="INSTALLATION.md#ios"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/ios-dark.svg"><img src="assets/ios.svg" alt="iOS" height="26"></picture></a>
  <a href="INSTALLATION.md#mac-catalyst"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/mac-catalyst-dark.svg"><img src="assets/mac-catalyst.svg" alt="Mac Catalyst" height="26"></picture></a>
  <a href="INSTALLATION.md#web"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/web-dark.svg"><img src="assets/web.svg" alt="Web" height="26"></picture></a>
  <a href="INSTALLATION.md#android"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/android-dark.svg"><img src="assets/android.svg" alt="Android" height="26"></picture></a>
  <a href="INSTALLATION.md#unity"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/unity-dark.svg"><img src="assets/unity.svg" alt="Unity" height="26"></picture></a>
  <a href="INSTALLATION.md#unreal-engine"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/unreal-dark.svg"><img src="assets/unreal.svg" alt="Unreal Engine" height="26"></picture></a>
</p>

## Try Wink in your app

1. [Pair your device](INSTALLATION.md#pair-your-device) with your project’s channel.
2. [Send your first task](INSTALLATION.md#your-first-task) and check **Inbox** for the reply.

## Adapt Wink to your project

- For **Apple apps**, [share the current SwiftUI screen](SwiftUI.md#share-screen-context) or [enable Wink for TestFlight](TESTFLIGHT.md).
- On the **web**, [use separate channels on the same port](WEB.md#several-projects-at-one-address), [configure a content security policy](WEB.md#pages-with-a-content-security-policy) or [record a tab](WEB.md#recording-on-a-computer).
- For **games**, [install Unity](INSTALLATION.md#unity), [install Unreal Engine](INSTALLATION.md#unreal-engine) or [connect a Unity WebGL build](INSTALLATION.md#unity-webgl).

## Work on the SDK

- [Contribute to Wink](../CONTRIBUTING.md) and [check parity across platforms](PARITY.md).
- Read the [protocol](PROTOCOL.md) for message flow, limits and errors.
- Use the [sealed format](SEALED-FORMAT.md) and [test vectors](SEALED-FORMAT.md#test-vectors) for wire compatibility.
