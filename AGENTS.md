# Wink SDK for coding agents

## Add Wink to a project

Use the project's existing build conventions. Follow the relevant section of the [installation guide](docs/INSTALLATION.md).

| Project | Entry point |
|---|---|
| Xcode or Swift Package Manager | [iOS](docs/INSTALLATION.md#ios) · [Mac Catalyst](docs/INSTALLATION.md#mac-catalyst) · [TestFlight](docs/TESTFLIGHT.md) |
| Website | [Vite](docs/INSTALLATION.md#vite) · [Next.js](docs/INSTALLATION.md#nextjs) · [Other sites](docs/INSTALLATION.md#any-other-site) |
| Android Gradle project | [Android](docs/INSTALLATION.md#android) |
| Unity project with Packages/manifest.json | [Unity](docs/INSTALLATION.md#unity) |
| Unreal project with a .uproject file | [Unreal Engine](docs/INSTALLATION.md#unreal-engine) |

For a company project, flag the [license terms](LICENSE.md) before installation.
Keep Wink and any native client out of production. Check the button in development and inspect the release bundle.
Unity and Unreal support local drafts without the [macOS client](docs/INSTALLATION.md#game-client-for-macos). Verify connection availability separately.

Use the default Wink Cloud connection unless the owner asks for another supported setup.
Leave pairing and microphone consent to the person using the app. Never request pairing digits or put them in code.
For sites with a content security policy, follow the [web guide](docs/WEB.md#pages-with-a-content-security-policy) without weakening production policy.

## Change the SDK

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [parity contract](docs/PARITY.md).
The native adapters live in `ios/`, `android/`, `unity/` and `unreal/`. Unity and Unreal share the client in
`scripts/engine-client/`. Web packages live in `web/packages/`. Edit sources and regenerate derived files.

Use the iOS overlay in `ios/Sources/Wink` as the visual reference. See [design specs](brand/SPECS.md), `ui/icons.json` and
`ios/Sources/Wink/Localizable.xcstrings`. For wire changes, see the [protocol](docs/PROTOCOL.md),
[sealed format](docs/SEALED-FORMAT.md) and `docs/vectors/`.

Reproduce the regression with an existing test or add a failing case. Keep all targets in the plan.
[Runtime and visual evidence](scripts/parity/PROOF.md) must come from the same CI run as the tested tree.
Report vulnerabilities through [SECURITY.md](SECURITY.md).
