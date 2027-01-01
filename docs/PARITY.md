# The SDK integration contract

Pull requests require Runtime evidence and SDK parity. The ten-minute Runtime evidence job
uses standard GitHub-hosted Ubuntu runners with Chrome, no private runners or signing credentials.
It validates the catalog against the trusted base and runs portable regression suites. Other
required package and platform jobs run separately. Queue time is outside the job timeout.

Before publication, **run every shared case on every target**, even for a fix to one integration. When you test Send,
for example, check what appears on screen and what arrives at the receiver.

Every pull request needs passing results from the actual apps, games and browsers. A successful
build, a shared selector or a test that simulates a device can’t establish parity on its own.

Published test cases retain their original wording. In the current UI, read **Channel** as **Project**
and **Copy channel ID** as **Copy project ID**. The control ID remains `control.copy-channel`.

## Plan a candidate

Start with a clean checkout of the proposed merge and stage all changes. Use the pull request’s
base commit. Check that it’s current before testing and again before merging. If the base is
`origin/main`, run these commands from the SDK root.

```sh
python3 -I -B scripts/parity/gate.py plan --base origin/main
python3 -I -B -m unittest discover -s scripts/parity -p 'test_*.py'
```

The plan pairs each case with every target. Only completed runs can pass.

- [Controls](../ui/parity/controls.json) match the [options](../ui/options.json) one for one.
  If a platform offers an equivalent action, try it and check for the same result. If the result
  is missing, record the gap and stop. Documenting a difference doesn’t make the case pass.
- [Flows](../ui/parity/flows.json) describe what should happen when you open Wink offline, reach
  a quota, recover a session, exchange messages after pairing, send attachments, resize the host
  or reopen Wink. They also check that production builds exclude Wink.
- [Targets](../ui/parity/targets.json) list the environments to test. Every plan includes Apple
  and web. Android, Unity and Unreal are each required as soon as their source is present.

For each web integration, test Chrome, Firefox and WebKit on desktop, Safari on iOS and Chrome on
Android. On mobile, record the page, use touch controls, change the viewport and check the replay.

A branch plan covers only the integrations in that checkout. Run `plan --all` and `verify --all`
in a separate checkout with all registered families. Final `verify` requires the full set even
without `--all`.

The source digest covers the sorted Git index entries, including blob IDs, paths and executable
bits. If anything in the proposed merge changes, even a test, plan again and collect fresh evidence.

### Run each case

1. Start with disposable test accounts and an isolated relay. Reset the fixture between trials.
2. Check the visible result and accessibility. Where relevant, check the task state in the host,
   request and retry counts, quota changes and what persists. Keep paired recordings and traces
   out of Git.
3. Compare the production build of the same host. Inspect the packaged files and launch the app.
   For Unreal, check each relevant Shipping and Test package.

Leave the result pending if you lack an editor, device, permission, license or complete package inventory.

## Native integrations

Every integration except web must use native UI inside the host process. Keep the installation
self-contained. Wink must work without a WebView, external browser UI, Node, an embedded script
runtime or a companion process.

- **Android** uses platform views. Test phones and tablets, including a device with an old system
  WebView. In `android-webview`, the host app uses a WebView. Check that Wink still uses native views.
- **Unity** draws inside the player. Test the Game view and all supported players.
- **Unreal** uses Slate. Test Play In Editor (PIE), game and client configurations.

### Before you build

If the checkout includes Android, Unity or Unreal, set `PARITY_BASE` to the pull request’s base
commit and run `python3 -I -B scripts/parity/gate.py native --base "$PARITY_BASE"`.
Add `--all` in the combined checkout.

This read-only scan checks the shared Swift client and all registered native source directories,
including new families. It rejects known embedded browser code, web assets and old companion
entry points. The same scan runs during `verify` before it accepts runtime results. It can miss
dependencies, aliases and binaries. Unity and Unreal must package the same four font files as
iOS. Check which fonts each device actually loads in case it falls back to another font.

The staged SDK determines which suite runs. Companion adapters keep their browser regression
tests. Native ports must include native tests and can’t mix native and companion code. Keep the
review pending during the port. Before retiring a legacy runner, review the equivalent native
scenarios and the same negative controls.

### Run the native checks

Use a disposable macOS worker without elevated privileges. Run the trusted copy of
`scripts/parity/native.py` with `python3 -I -B` and the family name. It runs offline in a fresh
working directory. Unity and Unreal need .NET 8. Unreal also needs a C++17 compiler.

For Android, rebuild both AARs independently offline. Compare them with the packaged AARs using
the trusted `aar.py` with `--rebuilt` and `--rebuilt-development`. Run the documented debug and
release consumer checks.

[Inspect the running host and both packages](../scripts/parity/PROOF.md#prove-that-wink-runs-inside-its-host).
For every case, collect a visual result and a separate functional trace. A source scan, compiler
check, mock, standalone Chrome screenshot or passing browser suite can’t establish that Wink ran
inside the host.

### Test Unity WebGL

Build the [connected development player](INSTALLATION.md#unity-webgl). Unity must draw the
controls and provide the game frames. Don’t implement Wink in the surrounding page. The WebGL
plug-in handles browser transport, recording and playback. Run the bridge checks from the SDK
root with Node.js and Chrome.

```sh
node 'unity/Tests~/WebGL.mjs'
node --test scripts/engine-client/webgl/client.test.mjs
node scripts/engine-client/webgl/test.mjs ../wink-unity-webgl
```

Run the planned cases in the real development player. Include first load, browser reload and
reconnect. Make a fresh WebGL release build and check that it contains no client symbols or worker files.

## Review every contribution

1. Record the case ID, host, development package and distribution package. Reproduce the failure
   on the previous revision. Repeat the test on the proposed merge with the same fixture.
2. [Compare each visible state](../scripts/parity/PROOF.md#compare-each-visible-state) for every
   control and flow, including intermediate states. Check what changed on screen and what happened
   at the receiver. Compare each target with the approved `ios-phone` frame for the same case.
   On every other target, record that frame’s digest in `iosReference`.
3. [Compare the private observations with iOS](../scripts/parity/PROOF.md#compare-all-observations)
   for every case and target. Check the order of effects, content, which controls are enabled,
   their hierarchy, geometry and styling. If the overlay isn’t visible, capture the resulting
   host state. Inspect [native text and icons](../scripts/parity/PROOF.md#check-high-density-text-and-icons)
   at 1×, 2× and 3×.
4. Keep a separate baseline for each target and rendering environment. Before accepting a new
   reference, check that behaviour and layout match across platforms. A missing target or a
   different outcome blocks approval.

### Web adapters

Run the Chrome overlay comparisons for the published web-based adapters. The tests load each
generated entry point with a local transport double. They compare the geometry and PNGs of the
Wink mark, bar and enabled Send button with the web version in the same Chrome process. Test
360×800 and 1024×768 in both light and dark mode. Hiding the mark glyph or the Send icon must
change the corresponding pixels.

Using the same runtime, candidate web build and synthetic host surface reveals differences
between adapters. Catching shared regressions requires an independently approved reference.
These comparisons can’t verify a native device or a game.

The web runner checks named scenarios as well as page totals. Once the trusted base includes
a recovery scenario, removing its retry sequence must fail the check.

### Android packages

When Android is present, the adapter suite compares the sample’s prebuilt library, dependency
metadata and bundled resources with the regenerated bridge. A resource check alone can’t verify
the Kotlin classes. For each review, generate Maven with `:wink:packageWink` and `package-maven.py`,
then run `:wink:verifyWink` and the native
checks in [`android/README.md`](../android/README.md) on the actual APKs. Record the build output,
hashes, installation and release exclusion in the `flow.minimal-install` trace.

### Before rollout

Combine all supported integrations in a disposable checkout, including features on other branches.
Run `plan --all` and `verify --all` on that exact tree. Never reuse results for another candidate.
A missing target or reference, an unlicensed editor or an incomplete run leaves the result pending.

## Add an integration

1. Give the integration its own top-level directory or a package directly under `ios/Sources/`,
   `web/packages/` or `web/examples/`. Register the root, family and distinct target IDs in
   [targets.json](../ui/parity/targets.json). Use the top-level directory name for the family
   and set `required: true`. Add a target for each supported consumer, runtime or host configuration
   that needs its own run.
2. Add named Node tests in `scripts/parity/<family>.mjs`. Build the actual adapter, exercise its
   connection to a real host and check the result in the receiving component. Test a release
   build without Wink. Include a regression that fails without your change. For a legacy adapter,
   also compare the bundled modules with the candidate’s web core. CI runs every registered suite
   present in the checkout.
3. For each new feature, add its control or flow, the action to take and the expected effect.
   Keep existing cases, roots and targets in the plan. To change a published expectation, submit
   the policy change for separate review. Keep testing the old behaviour while it’s supported.
4. Test the new integration and every existing one against the same source digest. Follow the
   [runtime review procedure](../scripts/parity/PROOF.md). Share only sanitised observations and
   artifact digests with the change. A reviewer must independently verify the underlying evidence.

Discovery looks at source directories. It can miss a new product inside an existing package and
can’t tell whether a named test checks the right result. Reviewers must inspect new entry points,
conditional compilation, exports, build metadata, supported platforms and the assertions themselves.

## Repeat the automated checks

Use disposable checkouts. Run the Swift, simulator, Catalyst, device, browser and vector jobs in
[the workflow](../.github/workflows/tests.yml).

For adapter tests, use Node 24.24.0 or 26.7.0. Both work with the test peer. Node 24.7.0 can’t sign
the invitation with the required non-empty ML-DSA context. Keep the protocol and context intact.

For the web and adapter checks, start on a Mac with Chrome. Prepare the runner list before you
build anything.

```sh
set -eu
runners="$(mktemp)"
PARITY_BASE="$(git rev-parse --verify 'origin/main^{commit}')"
export PARITY_BASE
node scripts/parity/web-suite.mjs --preflight
python3 -I -B scripts/parity/gate.py runners --base "$PARITY_BASE" > "$runners"
npm ci --prefix scripts/sealed-vectors
npm ci --prefix web
(cd web && npm run lint && npx --no-install playwright install firefox webkit)
node --test scripts/parity/web-suite.test.mjs scripts/parity/adapters.test.mjs
node scripts/parity/web-suite.mjs
npm ci --prefix scripts/parity/browser
node scripts/parity/browser.mjs
node scripts/parity/adapters.mjs "$runners"
```

The preflight checks queue scenario labels before installing dependencies or launching browsers.
If the reply recovery sequence is incomplete, combine the matching SDK core and complete tests in
one checkout. Never copy labels to pass the check. The full runner independently checks that each
event passed, including retry timing, hidden state and fresh confirmation from the host.

The web suite builds the core first. The examples use synthetic interactions in Chrome. Engine
suites also need .NET 8 and a C++ compiler. You still need the device runs. A missing browser,
failed build, skipped required case, failed adapter or incomplete review blocks approval.

## Enforce the result

Run `python3 -I -B scripts/parity/hosted.py` after installing and building the web workspace.
It covers pairing, media, retry and delivery, persistent state, conversations, and WebGL.
For severe defects confirmed as critical by the independent reviewer, require a regression
that fails before the fix and passes afterwards. Add a specific prevention rule to the
affected repository’s AGENTS.md and link the required test there.
Add a Node regression under `scripts/parity/critical/*.test.mjs`, or extend a suite already
required by the hosted job. For a device-specific issue keep the native reproduction in
the lab as well. A portable test never counts as a device observation.

Require **SDK parity** on up-to-date branches. All six jobs it depends on must pass.
The eight-case device profile is a private rehearsal. Publication requires all 147 cases
on all 32 targets against the same source. Keep device traces, reference images and
the signing account outside public PR jobs. Never substitute cached evidence for a new run.

### What version 8 requires

Run all three checks on every target. For native integrations, keep the runtime evidence from
the host and each case’s visual comparison and functional trace.

- [Delivery](../scripts/parity/PROOF.md#required-delivery-review-on-every-target).
  Test recovery with and without a relay acknowledgement. Reconnect from the stored cursor,
  revoke live connections and retry a task with a screenshot, audio and video. Record the quota
  changes and compare the recovered files. Each runtime needs independent client, receiver and
  relay traces. Testing a desktop language binding alone can’t verify the app.
- [Text counters](../scripts/parity/PROOF.md#compare-both-text-counters).
  Try all 25 inputs in both a new message and a reply. Record the displayed balance, unit and
  visible number. Check that the input stays exactly as entered. Record whether Send is enabled
  and compare both sets of controls visually.
- [Gestures](../scripts/parity/PROOF.md#measure-input-and-capture-behavior).
  Count activations in the host, check what Wink captured and record what the receiver saw.
  Compare the results with the shared contract even when the approved images match.

Versions 1 through 7 can’t verify this format. Independently review the verifier, comparator and
workflow. Establish a trusted version 8 base and collect fresh evidence for the resulting candidate.
Never combine approval under an older policy with new artifacts.

### Set up CI for the first time

Review the workflow and verifier at a fixed commit. Run that exact verifier from outside the
checkout against the combined tree. The base must include the reviewed tools before the runtime
job can use them.

Protect the workflow, collector configuration, references, contract and verifier from unilateral
changes. Restrict the runner group to approved workflow revisions. A runner label alone can’t
enforce that restriction. Test the protection with an incomplete change. Missing collectors,
evidence or runners must block merging.

## Release a reviewed build

Restrict build tag creation to release maintainers and protect the release workflow.

Create a lightweight `build/X.Y.Z` tag only at the current tip of protected `main`. The release
review job normally repeats the runtime checks on that checkout before the publish job can start. If
`main` advances, start again from the new reviewed commit. You can still test builds from branch
pushes without a release tag.
