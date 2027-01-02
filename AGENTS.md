# Wink SDK for coding agents

## iPad panel placement

Run BarFitTests on an iPad simulator when changing panel placement. Check the snapped bar on both sides, safe area margins and the gap before clamping a panel to its minimum width. Inbox always replaces the bar. At 320×568 and 390×844, open both a question and a reply from Inbox and check that the full Conversation title fits without the bar. Open the composer at the same sizes and compare it with iPhone. Keep the bar alongside when the panel fits at 440×956.

## Required Apple delivery regression

Run the [resumed upload regression](scripts/parity/critical/macos/mediaBadComplete.mjs) with `node --test scripts/parity/critical/macos/mediaBadComplete.mjs` on an arm64 Mac with the swift-macos Xcode toolchain, Node 22.13+ and Python 3 before changing Courier, Relay or upload recovery. Keep all three native modules named .mjs. Ubuntu recursively discovers *.test.mjs and cannot execute Darwin arm64 probes. Keep both explicit swift-macos steps mandatory.

A resumed upload can return 400 bad_file at completion before any envelope POST. Treating this as an uncertain delivery expires a recoverable task. Preserve the source digest and retry deadline on a quiet connection. Check one automatic renewal and one accepted envelope. A second refusal must leave zero envelope POSTs and allow a single manual retry with the original bytes and a new linked ID. Keep the passive controls uninterrupted. In the separate reactivation test, stopping delivery cancels its timer. Restoring it four times before the same deadline must rearm that exact wait without posting early. Check relay clock skew of both +90 and -90 seconds across the suite. Also flip the offset four times during reactivation and verify manual recovery after a second refusal.

The shared wake keeps only the earliest deadline. Skipping another held task without scheduling its remaining wait can strand it after the first timer fires. The same [concurrent deadlines regression](scripts/parity/critical/macos/concurrentDeadlines.mjs) requires both independent tasks to retry automatically on a quiet link, each after its own deadline with identical envelope bytes. In separate runs prime only the second or only the first task with two prior holds and require deadlines more than one second apart inside the test.

Run the [clock correction regression](scripts/parity/critical/macos/clockCorrection.mjs) with `node --test scripts/parity/critical/macos/clockCorrection.mjs`. Comparing relay timestamps computed with different offsets can keep a later timer. Compare pending timers on the device clock. After correcting the offset from -90 to zero, the shorter new hold must preempt the old timer and both retries must keep their original bytes and device deadlines.

## Next.js production isolation

Keep the adapter import inside the development branch in both example routes. An early 404 alone can leave a dynamic import in the production server bundle. After installing the browser suite dependencies, run `node --test scripts/parity/browser/next-production.test.mjs` and keep the installation examples in sync.

## Web upload regression

Run the [web completion regression](scripts/parity/critical/webBadComplete.test.mjs) with `node --test scripts/parity/critical/webBadComplete.test.mjs` after provisioning web dependencies. A loop-local attempt count resets on every send, so a repeated 400 bad_file at completion can keep reserving uploads without an envelope. The proposed bound is one replacement per attachment across sends, including a cut in that replacement. Run the [fresh upload regression](scripts/parity/critical/webFresh.test.mjs) too. A guard based only on an existing upload ID misses the first refusal of a fresh upload. Require exactly two reservations across four sends and one envelope only if the replacement succeeds. Preserve the ciphertext and never turn a lost envelope response into permission to send a new task.

Run the mandatory [autonomous queue regression](scripts/parity/critical/webCycle.test.mjs) with `node --test scripts/parity/critical/webCycle.test.mjs` on Node 24+ with Python 3 and web dependencies. Keep it in recursive *.test.mjs discovery. It always runs both CUT=0 and CUT=1 in separate processes, including a 503 during the replacement. A periodic refresh can restart the exhausted upload even without another user send. Require a stable badFile hold after two rejections, no envelope until Resend, and a single accepted replacement with the same source digest and previous ID after two simultaneous Resend actions. This headless queue test substitutes storage, presence and rendering. It does not certify browser behavior.

Run the [mixed refusal regression](scripts/parity/critical/webMixed.test.mjs) alongside the queue test. Discarding completed multipart state loses the earlier renewal, and restarting after an envelope refusal can reset the upload budget. Check both orders with and without a cut. For a single attachment preserve the two-reservation bound and surface badFile after the second definite refusal. Never retry an uncertain envelope under a new ID.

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
