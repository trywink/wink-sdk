# The SDK integration contract

Every pull request runs the same checks, including changes to existing consumers. A working build,
a shared selector and an integration test that substitutes the device each answer a different
question. A parity claim needs a passing result from the actual consumer for every shared case.

## Plan a candidate

Work from a clean checkout of the proposed merge result. Stage changes before planning. Use the
base commit of the pull request. Confirm that the base is current before testing and again before merge.

```sh
python3 -I -B scripts/parity/gate.py plan --base origin/main
python3 -I -B -m unittest discover -s scripts/parity -p 'test_*.py'
```

The plan is the Cartesian product of its case and target lists. The source digest covers the sorted
Git index records, including blob IDs, paths and executable bits.
A different merge result needs fresh evidence. All changes to the candidate count, including tests.
A partial plan covers only the integrations in this checkout. Final `verify` requires the full matrix
even without `--all`. A plan by itself is never a pass.

- [Controls](../ui/parity/controls.json) follow [the option list](../ui/options.json) one for one.
  On platforms with an equivalent action, exercise that path and check the same outcome. If an outcome
  is missing, record the gap and stop. A documented difference cannot be counted as success.
- [Flows](../ui/parity/flows.json) specify observable effects, including offline opens, quota, recovery,
  paired messaging, attachments, changes of size, re-entry and production exclusion.
- [Targets](../ui/parity/targets.json) enumerate runtime variants. Apple and web are present in every
  candidate. The three reserved adapters become mandatory when their source is present. An absent branch
  has no result. Use `plan --all` and `verify --all` to require all registered families together.
  Each web consumer needs Chrome, Firefox and WebKit on desktop, plus Safari on iOS and Chrome on
  Android. Record the page on mobile. Check the replay after touch interaction and a viewport change.
  A combined validation checkout is separate from the independent consumer branches.

Start each trial with disposable test accounts and an isolated relay. Check the visible result,
accessibility, task state at the host, request and retry counts, quota effects and persisted state
where relevant. Restore the fixture between trials. Keep paired recordings and traces outside Git.
Compare a production build of the same host, including the packaged files and launch behaviour.
In Unreal check each relevant Shipping and Test package. If the editor, device, permission, license
or a complete package inventory is missing, leave the result pending.

## Native integrations

All families except web require an in-process native UI. Android uses platform views, Unity draws
inside the player, and Unreal uses Slate. No Wink code may depend on WebView, external browser UI,
Node, an embedded script runtime or a companion process. Keep the installation self-contained.
Exercise Android phone and tablet, including an old system WebView. The existing `android-webview`
scenario tests coexistence with a host that uses WebView itself. Wink must still use native views.
Test Unity in Game View and its supported players, and Unreal in PIE, game and client configurations.
In a WebGL player the surrounding page must not implement Wink. Build the connected development
package following [Unity WebGL](INSTALLATION.md#unity-webgl). Unity draws the controls and provides
the game frames. The WebGL plug-in handles browser transport, recording and playback. From the SDK
root, run the bridge checks with Node.js and Chrome.

```sh
node 'unity/Tests~/WebGL.mjs'
node --test scripts/engine-client/webgl/client.test.mjs
node scripts/engine-client/webgl/test.mjs ../wink-unity-webgl
```

Check a fresh WebGL release output for absent client symbols and worker files. Run the planned cases
in the real development player, including the first load, browser reload and reconnect.

In a checkout containing Android, Unity or Unreal, run
`python3 -I -B scripts/parity/gate.py native --base "$PARITY_BASE"` before building.
Add `--all` in the combined checkout. This read-only scan rejects known embedded browser code,
web assets and previous companion entry points in SDK sources. The same check runs during
`verify`, before accepting the runtime results. It does not inspect every dependency, alias or binary.
The scan covers the shared Swift client and the registered native source roots, including
new families. Unity and Unreal must package the same four font files as iOS. Check the
loaded fonts on each device as well. Fallback at runtime is still possible.
The adapter runners select the suite from the staged SDK. Existing companion adapters keep
their browser regressions. A native port must provide its native tests and cannot mix routes.
Neither a passing browser suite nor a source scan establishes a native runtime result.

Use an unprivileged, disposable macOS worker for the native checks. Run the trusted copy of
`scripts/parity/native.py` with `python3 -I -B` and the family name. It runs offline with a fresh
working directory. Use .NET 8 for Unity and Unreal and a C++17 compiler for Unreal. For Android,
also compare both AARs with independent offline builds using the trusted `aar.py` with
`--rebuilt` and `--rebuilt-development`. Require the documented debug and release consumer checks.

Require a visual result and a separate functional trace for every case. Inspect
[the running host and both packages](../scripts/parity/PROOF.md#prove-that-wink-runs-inside-its-host).
A mock, a standalone Chrome screenshot, a compiler check or the older web adapter regressions cannot
clear this requirement. Leave the review pending during a port. Retiring a legacy runner requires
review of its equivalent native scenarios and the same negative controls.

## Review every contribution

- Record the case ID, host, development package and distribution package. Reproduce the failure on
  the previous revision, then repeat against the reviewed candidate with the same fixture.
- Require the [visual comparison](../scripts/parity/PROOF.md#compare-each-visible-state) for each
  control and every flow, including intermediate states. Check the effect
  at the receiving end as well as the visible change. On each target other than iOS,
  record the approved `ios-phone` reference digest in `iosReference` after comparing it with iOS.
  Keep a separate baseline per target and rendering environment. Review equivalent behaviour and layout
  across platforms before accepting a new reference.
- [Compare the private observations with iOS](../scripts/parity/PROOF.md#compare-all-observations)
  for every case and target. Check ordered effects, content, enabled state, control hierarchy,
  geometry and styling. Capture host postconditions for flows without a visible overlay.
  Include [native text and icon detail](../scripts/parity/PROOF.md#check-high-density-text-and-icons)
  at 1×, 2× and 3×. A missing target or a different outcome prevents approval.
- Run the Chrome overlay comparisons for the published web-based adapters. The gate uses the
  actual generated entry points with a local transport double. It compares geometry and PNGs of
  the mark, bar and enabled Send button with web in the same Chrome process. Both 360×800 and
  1024×768 run in light and dark mode. Hiding either the mark glyph or the Send icon must change
  its pixels. The checked runtime, candidate web build and synthetic host surface are deliberately
  shared. This finds adapter drift. A shared regression still needs an independent approved reference.
  These comparisons cannot serve as native device or game evidence.
- The web runner requires named scenarios in addition to page totals. Once a recovery scenario is
  present on the trusted base, deleting the retry sequence cannot silently reduce coverage.
- When Android is present the adapter suite also checks the prebuilt library consumed by the sample,
  its dependency metadata and bundled resources against the regenerated bridge. For each Android review,
  rebuild with `:wink:verifyWink` and run the native checks in `android/README.md`
  on the actual APKs. Capture the build output, hashes, installation and release isolation in the
  `flow.minimal-install` trace. The static resource check alone cannot certify the Kotlin classes.
- A feature on a separate branch is absent from a single-branch pass. Before rollout, build a disposable
  composition containing every supported integration. Run `plan --all` and `verify --all` on that exact
  tree. Never transfer its results to a different candidate. A missing target, unlicensed editor, missing
  reference or partial run leaves that result pending.

## Add an integration

1. Put each new integration in its own top-level directory or its own immediate package in
   `ios/Sources/`, `web/packages/` or `web/examples/`. Register its root, family and distinct target IDs.
   Use `required: true` for new integrations. Give the family the name of its top-level directory.
   Add a target whenever another supported consumer, runtime or host configuration needs its own run.
2. Add `scripts/parity/<family>.mjs` with named Node tests. Build the actual adapter, test a real host
   boundary, assert the result in the receiving component, and cover a release build without Wink.
   Include a regression that fails without the change. Every registered suite runs in CI when present.
   For a legacy adapter, also compare its bundled modules with the candidate's web core.
3. For each new feature add its control or flow, action and expected effect. Existing cases, roots
   and targets cannot silently disappear. A change to a published expectation needs a separately
   reviewed policy migration. Keep the old behaviour covered while it is supported.
4. Test every existing consumer and the new one against that same source digest. Follow the
   [runtime review procedure](../scripts/parity/PROOF.md). Share only sanitised observations
   and artifact digests with the change. A reviewer must independently confirm the underlying evidence.

Discovery uses source roots. It cannot infer a new product hidden inside another package or tell
whether a named test checks the correct outcome. Reviewers must check new entry points, conditional
compilation, exports, build metadata, supported platforms and the assertions themselves.

## Repeat the automated checks

Use disposable checkouts. For adapter tests use Node 24.24.0 or 26.7.0 as verified with the
test peer. Node 24.7.0 cannot sign the invitation with the required non-empty ML-DSA context.
Do not change the protocol or omit the context to make an older test runtime pass. Run the Swift, simulator, Catalyst, device,
browser and vector jobs in [the workflow](../.github/workflows/tests.yml). For the web and adapter
parts on a Mac with Chrome, prepare the runner list before any build products exist.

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

The preflight checks the queue scenario labels before installing dependencies or launching browsers.
If a candidate contains only part of the reply recovery sequence, use a composition with the matching
SDK core and complete tests. Never copy labels to satisfy the check. The full runner independently
requires each actual passing event, including retry timing, hidden state and fresh host confirmation.

The web suite builds the core first. The examples exercise Chrome with synthetic interactions.
Engine suites also need .NET 8 and a C++ compiler. These checks complement the device runs.
A missing browser, failed build, skipped required case, failed adapter or incomplete review blocks the gate.

## Enforce the result

The required check is **SDK parity**. Its six dependencies must all succeed. The runtime job uses
the verifier from the trusted base and collects [private results](../scripts/parity/PROOF.md#verify-in-ci)
in the same job. Never supply evidence from a pull request, a cache or an earlier run.

Version 8 requires [delivery evidence from each target](../scripts/parity/PROOF.md#required-delivery-review-on-every-target).
Test recovery with and without a relay acknowledgement, reconnect from the stored cursor, revoke
live connections and retry a task containing a screenshot, audio and video. Record the observed
quota and compare the recovered files. Each runtime needs independent client, receiver and relay
traces. A desktop language binding alone cannot establish that its corresponding app passed.

Version 8 also requires [25 text inputs in both composers](../scripts/parity/PROOF.md#compare-both-text-counters)
on every target. Record the displayed balance, unit, visible number, exact input preservation and
actual Send availability. Compare both sets of controls visually. The review retains native runtime
evidence and both forms of evidence for each native case.
It also requires [measured gesture outcomes](../scripts/parity/PROOF.md#measure-input-and-capture-behavior)
on every platform. Compare the host activations, acquired content and receiver observations with the
shared contract even when the approved images match. Versions 1 through 7 cannot certify this schema.
Review the verifier, comparator and workflow independently, establish a trusted version 8 base and regenerate evidence for the resulting
candidate. Do not mix approval from an older policy with new artifacts.

For initial adoption, review the workflow and verifier at a fixed commit. Run that exact verifier
from outside the checkout against the combined tree. The base must contain the reviewed tools before
the runtime job can use them. Require **SDK parity** on up-to-date branches. Protect the workflow,
collector configuration, references, contract and verifier from unilateral changes. Restrict the
runner group to approved workflow revisions. A runner label alone does not enforce that restriction.
Test the protection with an incomplete change. Missing collectors, evidence or runners block merging.

## Release a reviewed build

Create a lightweight `build/X.Y.Z` tag only on the current tip of protected `main`.
The release review job repeats the runtime checks on that checkout before
the publish job can start. If the branch advances, start from the new reviewed commit.
Builds on branch pushes remain available for testing without a release tag.
Restrict creation of build tags to release maintainers and protect the workflow itself.
