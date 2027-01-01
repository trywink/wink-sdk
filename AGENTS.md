# Wink SDK for coding agents

## Add Wink to a project

For new installs, resolve the [latest stable release](https://github.com/trywink/wink-sdk/releases/latest) once. Use its published assets and verify downloads against `SHA256SUMS`. Respect existing version pins and lockfiles.
For SwiftPM, use Up to Next Major Version (`from:`) with the stable tag as the minimum. Follow the project’s dependency update policy. Use the matching Maven version for Android and the appropriate Unity or Unreal archive. Use the release tarballs for Web when matching a GitHub release.

Use the project's existing build conventions. Follow the relevant section of the [installation guide](docs/INSTALLATION.md).

| Project | Entry point |
|---|---|
| Xcode or Swift Package Manager | [iOS](docs/INSTALLATION.md#ios) · [Mac Catalyst](docs/INSTALLATION.md#mac-catalyst) · [TestFlight](docs/TESTFLIGHT.md) |
| Website | [Vite](docs/INSTALLATION.md#vite) · [Next.js](docs/INSTALLATION.md#nextjs) · [Other sites](docs/INSTALLATION.md#any-other-site) |
| Android Gradle project | [Android](docs/INSTALLATION.md#android) |
| Unity project with Packages/manifest.json | [Unity](docs/INSTALLATION.md#unity) · [WebGL](docs/INSTALLATION.md#unity-webgl) |
| Unreal project with a .uproject file | [Unreal Engine](docs/INSTALLATION.md#unreal-engine) |

For a company project, flag the [license terms](LICENSE.md) before installation.
Keep Wink and any native client out of production. Check the button in development and inspect the release bundle.
Unity desktop and Unreal include the Apple silicon development client. Unity WebGL includes its browser transport.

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

## Prevent critical regressions

When the independent reviewer confirms a severe defect as critical, include both
of these changes with the fix before closing it.

- Add or extend a required CI test. Record how it fails before the fix and passes
  afterwards. Keep a native reproduction when the failure depends on a device.
- Update the affected repository's AGENTS.md with the trigger, the behavior to
  preserve and the test that checks it. Link the test instead of copying its code.

### Attachment delivery

An attachment can become unreadable after the first successful read. If a later
read fails, keep the original attachment in the draft, report invalid media and
stop automatic retries. Never send a partial task or silently omit the file.
Run `node --test scripts/parity/critical/unreadable-attachment.test.mjs` when
changing delivery, attachment reads or retry handling.
