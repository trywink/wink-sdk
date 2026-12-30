# Runtime parity review

CI collects and verifies one complete run against the exact merge result. Keep the approved
references and device collectors outside the candidate. Keep private artifacts out of Git.

## Prepare the review

Stage every candidate file. Leave no unstaged changes to tracked files.
From the SDK root, create a plan outside the checkout. Use the approved base SHA from the
pull request, verified independently. Keep the same trusted verifier for the final command. During initial adoption, use an independently reviewed copy of the tools from a fixed tree.

```sh
set -eu
base="$(git rev-parse --verify 'origin/main^{commit}')"
review_dir="$(mktemp -d)"
for script in gate.py proof.py pixels.py contribute.py equivalence.py swatches.py waveform.py; do
  git show "$base:scripts/parity/$script" > "$review_dir/$script"
done
python3 -I -B "$review_dir/gate.py" plan --all --base "$base" > "$review_dir/plan.json"
```

Version 8 requires fresh observations. Version 7 reports lack the comparison evidence.
For an empty template run the next command. To initialise the comparison fields automatically
[collect the observations first](#compare-all-observations) and add `--compare` to this command.

```sh
python3 -I -B "$review_dir/contribute.py" draft "$review_dir/plan.json"
```

The complete review needs the combined checkout. Omit `--all` to prepare a partial draft on
a single branch. Final `verify` always requires the complete matrix. Keep `review_dir` outside Git. The draft command creates `inputs.json` and
`review.json` with private file permissions and refuses to replace either file. The inputs
exercise both text counters. To see the number of reported results by target and the first
missing or inconsistent field, run the following command as the review progresses.

```sh
python3 -I -B "$review_dir/contribute.py" check "$review_dir/plan.json"
```

This local check reads a draft. Once the report is complete it compares every private
observation, frame and trace again. CI repeats the checks with fresh results.

The draft fails verification until QA completes every field. The version is the integer `8`. The
`source` digest binds all candidate files in the Git index. A change there requires
a fresh plan, execution and review. Use non-empty printable text for each description.

| Field | What QA records |
| --- | --- |
| `reviewer` | CI run or local reviewer identifier |
| `identity` | Device or simulator model and the name of the app or test harness |
| `osVersion` | Operating system and numeric version |
| `environment` | Actual runtime and version, such as a browser, editor, player or WebView |
| `build` | SHA-256 of the tested package or archived build, which may run on multiple devices |
| `observed` | The behavior actually seen for this target and case |
| `trace` | Unique SHA-256 of the original external runtime trace for this target and case |
| `iosReference` | Approved frame digest for the same case on `ios-phone`, on every target except `ios-phone` itself |
| `equivalence` | Matching behavior and appearance digests from the iOS comparison below |
| `result` | `runtime-pass` only after QA has verified the expected behavior in that trace |

## Required delivery review on every target

Complete `delivery` for each target, including each browser, engine and device variant. Exercise the
tested package in that target's runtime. A desktop queue adapter, shared-library harness, standalone
peer or supervisor supplying a cursor cannot certify any target. The target's own restored client
must recover its state. Keep the planned target name, candidate source, tested build and device identity
equal to the enclosing review. Set `execution` to `target-runtime` only after observing that runtime.

Use fresh isolated accounts or independent quota baselines for the three scenarios. For each, save
three distinct private artifacts and enter their SHA-256 values in `targetTrace`, `receiverTrace`
and `relayTrace`. Include the scenario, target, identity, source and build in each artifact. QA
must inspect the actual process, durable state changes, matching sealed bytes, receiver effects
and account deltas. Never copy a trace across runs, roles, targets, screenshots or other evidence.
Record only measured results. The verifier checks the declarations and uniqueness of digests.
It cannot establish the origin of private recordings by itself.

* **withoutAck and withAck.** Send two text tasks. Kill and restore the target and receiver,
  including the pending envelope, inbox and cached reply. Verify rejection of a repeated task
  and byte-identical recovery of the reply. Commit the first result and its cursor durably
  before any relay acknowledgement. Use `POST /acks` through that cursor only in `withAck`.
  The local queue acknowledgement is separate. Restart the relay and client, restore a fresh
  session and observe the client's first hello. Record the ordered milestones in `events` as
  `local-commit`, optional `relay-ack`, `restart`, `restore`, `hello`. Read `committedCursor`
  from the durable commit, `restoredCursor` from client recovery and `cursor` from hello.
  They must agree and be positive. Set `cursorSource` to `restored-client`. Record the higher
  second reply number in `nextReply` and actual ordered frame numbers in `deliveries`.
  With an ACK only the second may arrive. Without one the first may also arrive once before
  the second. Reject that duplicate exactly once if present, otherwise record zero rejections.
  Accept the second reply, drain the queue, then connect again from its cursor and observe zero
  deliveries. Revoke with both sockets active. Both must close with 4403 and a fresh upgrade
  must return 403. The total quota delta must be two messages and zero media.
* **mediaRetry.** Upload and confirm three synthetic files (PNG, M4A, MP4) and save one pending
  envelope. Restore the sender and submit the same envelope three times across two relay restarts.
  Record HTTP statuses in order, 201, 200, 200. Compare all three sealed downloads and each
  opened file with its original. Restore the receiver, compare the three downloads again,
  reject the repeated task and recover the same sealed reply. The total quota delta must be
  zero messages and one media unit.

All three runs require zero duplicate effects and zero duplicate charges. Use integers for counts
and HTTP or close codes, booleans for observed conditions and ordered lists for sequences. See
`DELIVERY` in the trusted verifier for the exact measurement fields. Keep payloads, private keys,
tokens and personal data out of the report.


## Compare both text counters

In `control.characters-remaining`, exercise all 25 strings from the trusted `inputs.json` in
both a new message (`new`) and an existing conversation (`reply`). Use a paired, online test
channel with 280 characters and 5,000 UTF-8 bytes available per message, enough quota, no
attachments or other pending work, and a conversation that accepts a reply. Start each entry
with an empty composer. Inject the exact decoded string without Unicode normalization. Wait for
marked input to finish. Read each result from the running app and retain the original trace.

- Record the signed integer `left` and the displayed or accessible `unit` (`characters` or `bytes`).
  Read `number` from the rendered label, including any space and B. Use an empty string for a
  ring without a number. Check for clipping and ellipses at the normal text size.
- Set `unchanged` from a byte comparison of the editor contents against the input encoded as UTF-8.
  Read the actual boolean `sendEnabled` with that draft in place. A disabled placeholder or a
  value inferred from the counter is insufficient. Verify refusal and delivery separately in
  `flow.text-policy` with the host observing the results.
- Retain all 50 states in the trace. For the visual comparison use a fixed grid of the two
  composers' counter and Send regions for the empty, ascii-259, ascii-260, ascii-280, ascii-281,
  hangul, bytes-5000, bytes-5001 and both-over states. Compare actual raster crops in that order,
  with the new message above the reply, against the independently approved grid for the same
  target. Include the same margins and scale. Do not redraw the controls.

These checks include a decomposed Hangul syllable at the character limit, joined emoji and
a byte limit reached with only a few graphemes. Use the actual runtime on each target. A desktop
test of a shared class alone cannot establish what an engine or mobile device displays.

## Measure input and capture behavior

Record signed integer counts for the six gesture flows. Read the counters from a synthetic host,
the SDK capture boundary and a separate receiver. Reset them for each flow, after setup. Complete every
blank measurement from the trace, including zeroes. A missing measurement, a boolean or a count outside
the contract fails review even if the screen matches. Never prefill counts from the expected results.

- For the initial mark, start without a saved position on a surface large enough to hold the
  mark and badge. Verify that the one waiting task is visible on the badge.
  Measure the 64-unit button in host coordinates with the keyboard hidden.
  Record viewport dimensions, safe insets, scale and button bounds in the trace. Count one
  initial right anchor and one initial vertical match only if the centre is within one logical
  unit of 80% of the full host height, clamped to at least 48 units from each vertical safe
  edge. Allow the web badge its extra horizontal clearance. Count unintended opens during
  the drag, including transient opens. After moving left and folding, count a restored anchor only when both the new
  side and the settled vertical position are retained within one unit. Count any clipping of
  the button or its badge at either rest position. Compare the full initial host frame and
  retain the moved and folded frames with the trace.
- For the return drag count attempted reads of host content, starts of recording, new attachments and
  host activations across both gestures. Count reads even when an image is discarded before preview.
- For capture scope inspect the full attachment for each preview, outside the cropped thumbnail.
  A complete preview includes both intended corner labels. Count previews containing Wink or other
  window content in `foreignSurfaces`, at most once per preview.
- For reverse crop count the received images and correctly positioned corner labels. Check the marked
  cell once, then count images with forbidden border or tool content independently. Inspect decoded
  content before displaying it in a viewer, which may introduce its own border.
- For gesture ownership count leaked host activations, remaining pointer captures after release and
  subsequent intentional host activations. Include the game's own controls, even when they poll input.
- For picker interruption count acquisitions, new attachments and unintended activations before the
  deliberate host press. Count deliberate actions and active Wink overlays after reopening separately.

Keep the event log, receiver observations and images in the private trace. These counts do not prove
that a particular gesture occurred. QA must check the event sequence, scope and provenance.

## Identify artifacts

Use 64 lowercase hexadecimal digits per digest. Keep original traces and builds in private QA storage
indexed by digest. Each trace must identify its source, build, target and case. QA checks those bindings,
recomputes the digests and rejects reused traces, skipped runs, mocks and static checks as runtime proof.
Use synthetic test data. Keep credentials, raw traces and personal data out of the report.

## Prove that Wink runs inside its host

For each entry in the plan's `native` map, independently verify the expected `surface` in the
running app. Record its actual value. Both `externalUI` and `webRuntime` must be the JSON boolean
`false`. Test with no separate browser, JavaScript runtime, development server or companion
available to Wink. A bundled system WebView or a hidden script engine is also a dependency.
This concerns Wink itself. An unrelated screen in the host app can use a WebView. A Unity WebGL
player has a browser host, but Wink has to draw and handle input inside the engine's own surface.

Record four distinct SHA-256 digests of independent, target-specific evidence bundles. Each bundle
identifies the exact candidate, tested package and target.

- `surfaceTrace` records the native view or engine hierarchy, hit testing, focus and input return.
- `processTrace` records child processes, loaded runtime components and network traffic for the session.
- `buildInventory` records the SDK, dependencies and final development package contents.
- `releaseInventory` records the paired production package and launch check proving release exclusion.
  For Unreal include Shipping and Test. Record both inspection results in the bundle.

Each case on those targets needs both a functional trace and a visual comparison, including the
postcondition after a dismissal, error, idle period or recovery. A quiet screen cannot prove a quiet
network. Validate the trace independently. CI recomputes artifact digests.
The device collectors must establish that the events came from the tested app.

## Compare each target with iOS

For **every case on every target**, collect a separate trace and a full frame. Also record
the ordered actions, effects and visible controls on `ios-phone` and each other target in
the same logical viewport, with the same safe insets, font scale, locale, fixture and clock.
Use a host of the prescribed size or run the case again in a fixed-size host. Keep each
device's unscaled pixel review separate. The following example illustrates one step of the
private JSON format. Substitute the current source digest and use the actual observed values.

```json
{
  "version": 1,
  "source": "<source from plan.json>",
  "case": "flow.visual-inbox-compact",
  "target": "ios-phone",
  "width": 320,
  "height": 568,
  "steps": [{
    "action": "dismiss inbox",
    "effects": ["inbox closed", "host input restored", "sends=0"],
    "controls": [{
      "id": "scene", "parent": null, "role": "host", "text": "", "state": "active",
      "x": 0, "y": 0, "width": 320, "height": 568, "style": "scene-light"
    }]
  }]
}
```

Use one record per action. For delivery, discard, microphone denial and quota scenarios,
[`REQUIRED_STEPS`](equivalence.py) defines the minimum ordered actions and the effects each must report.
Record the actual counters and outcomes from the host, device and relay. For example, on `control.send`
the `send` action records `host.tasks`, `host.markedCapture` and `inbox.sameTask` as `name=value`.
Delivery totals remain in force through acknowledgements. Preview must send nothing, and
sending the replacement text must produce one task. On quota renewal both waiting counts
must return to zero. Draft state and per-operation debits are local to the reported action.
A second delivery must produce `host.tasks=2` and fail even if iOS also delivered twice.
Keep additional actions and effects. The other cases still require the reviewer to check the
meaning of the observed steps against each scenario.

Include the effects at the host, receiver and relay in the order
observed. Include all visible controls in display order, with stable IDs, parent before child,
literal text, state, style and exact logical bounds relative to the viewport. Define style names
in the shared fixture with font, weight, size, colors and shape. Keep inactive controls and the
host visible in the trace when appropriate. For a closed SDK, record the remaining host.
Use synthetic data and account for every visible and functional difference.

```sh
python3 -I -B "$review_dir/equivalence.py" "$review_dir/ios.json" "$review_dir/target.json"
```

The comparator reports the first differing field. On success copy its `behavior` and
`appearance` digests into `equivalence` for both observations. Verify the input target,
case and source against the plan before recording the pair. Every target must match the
same iOS observation for that case. The verifier rejects reused pairs between cases.
Keep the underlying observations and full traces private. A matching pair cannot establish
that the measurements came from the running app. QA checks that independently.

For `flow.visual-inbox-compact` and `flow.visual-inbox-regular`, measure the 320 × 568
and 390 × 844 hosts respectively. With standard type, both rows and all three counts must
be visible without scrolling or clipping. Record the scroll range in logical units, the
number of clipped controls, opening each conversation, the filter counts and host resumption.
Use the same frozen clock for the status and reply time. The comparator enforces these
logical sizes on both observations. It also requires 320 × 568 for `flow.visual-inbox-hidpi`
and `flow.visual-inbox-3x`, and 692 × 344 for `flow.visual-composer-fit`, independently of the physical pixel dimensions.

## Compare each visible state

Supply a `visual` object and a separate functional trace for every case, including web flows.
For infrastructure and release checks, capture the resulting host state even when Wink is absent.
Record the actual outcome at the receiver separately.
Use a disposable project with synthetic content, fixed time, fonts loaded,
animations settled, a stable viewport and a recorded appearance, locale, font scale and OS/runtime version.
Compare the same logical state across all supported platforms. For controls with transient feedback, capture
the active state before dismissal. Include the affected host area, focus and margins in the frame.

For every case, start with the independently approved `ios-phone` reference.
Inspect all states in the action and expected result, including intermediate dialogs, error
states, accessible controls and the return to the host. Retain the sequence in the trace.
If one frame cannot show every relevant state, use a fixed grid of unscaled frames in the
same order as the approved fixture. Check feature availability, content, layout, focus and
interaction against iOS. A missing view or action fails review even if the local baseline matches.

After that comparison, enter the digest of the approved iOS frame in `iosReference` beside
`visual` on each other observation. It must equal the same case's
`ios-phone` → `visual.reference`. Never derive the reference from a candidate capture.
The verifier checks this link and the matching behavior and appearance digests.
Pixel equality applies within each target and environment.

Use the independently approved reference for this target, case and environment. Keep the fixture,
reference identity, physical dimensions, capture provenance and interaction sequence in the private trace.
For a new target, QA first checks it against the reference consumer and approves the equivalent native
layout independently. Obtain separate design approval to change a reference. Never regenerate it from a
failing candidate as part of the test.

Export two separate full frames in top-down, tightly packed, unpremultiplied sRGB RGBA8 at native
resolution. No resizing, resampling, masks or lossy compression. Run the trusted comparator with the
recorded width and height in pixels. For example, for a 640 by 960 capture run

```sh
python3 -I -B "$review_dir/pixels.py" reference.rgba candidate.rgba --width 640 --height 960
```

Copy its JSON result into `visual`. A one-channel difference on a single pixel fails. The digest covers
the byte string `wink-rgba8-v1`, one zero byte, unsigned big-endian 32-bit width and height, then the
RGBA bytes. Keep the two originals private, including on failure. The verifier checks the dimensions,
matching digests and evidence fields. QA must verify the two inputs, their dimensions and their origins.
Identical screenshots alone cannot prove that a tap worked. The action and result still need a separate
runtime trace for every target and case.

## Check high-density text and icons

Run `flow.visual-inbox-hidpi` and `flow.visual-inbox-3x` on every target, including new frontends.
Use the same 320 × 568 logical host at 1×, 2× and 3×. Read the 320 × 568, 640 × 1136 and
960 × 1704 output buffers directly. Keep system text size at
100 percent. Confirm the backing scale, font raster size and source size of icon textures.
Inspect the actual glyph edges, counters and strokes at native resolution. Independently
check the reference before approving it, including on the device or game display.

Pass the complete title and close-icon rectangles as separate `x y width height` groups in
1× coordinates. These example bounds assume the English compact fixture. Confirm both
against the loaded fonts and host layout. Retain the rectangles and all three frames in the trace.

```sh
python3 -I -B "$review_dir/pixels.py" approved-2x.rgba actual-2x.rgba \
  --width 640 --height 1136 --one-x actual-1x.rgba --text 26 130 54 26 --icon 263 131 22 22
python3 -I -B "$review_dir/pixels.py" approved-3x.rgba actual-3x.rgba \
  --width 960 --height 1704 --one-x actual-1x.rgba --two-x actual-2x.rgba \
  --text 26 130 54 26 --icon 263 131 22 22
```

The comparator requires an exact full-frame match at each density. It evaluates detail with
premultiplied samples so hidden RGB cannot establish contrast. It rejects blank samples,
repeated pixel blocks and ordinary bilinear expansion, allowing one channel level for
interpolation rounding in the bilinear diagnostic only. At 3× it checks for nearest-neighbor
and bilinear enlargement from both lower densities. Retain the 2× result independently.
Inspect the runtime framebuffer before any editor scaling or thumbnail compression. This check covers two common
resampling paths. QA must still inspect blur, clipping, font fallback and any other rendering
artifacts. A larger PNG or increased text size alone cannot establish native detail.

## Compare all observations

Save the [private JSON observations](#compare-each-target-with-ios) as separate regular files next
to `plan.json`. Use the exact target ID, two underscores, the case ID and `.json`. For example,
`ios-phone__flow.visual-inbox-compact.json` and `android-tablet__flow.visual-inbox-compact.json`
describe the same scenario. Include a file for every target and case in the plan.

In a fresh review directory containing the trusted scripts, plan and observations, run

```sh
python3 -I -B "$review_dir/contribute.py" audit "$review_dir/plan.json" > "$review_dir/gaps.json"
python3 -I -B "$review_dir/contribute.py" draft --compare "$review_dir/plan.json"
```

Each comparison checks the candidate digest, target and case from the plan. A missing file,
changed reference or first difference stops draft creation. Success fills only the equivalence
digests. The reviewer must still check provenance, trace contents, runtime results, full frames,
high-density detail and measurements. Keep the observations private. After filling in the review,
`check` repeats the comparisons and rejects stale digests, including a change shared by all targets.

### Collect frames and traces automatically

Use the same private filename stem as each observation. Store two independent files
ending in `.reference.rgba` and `.rgba`, a non-empty `.trace` (up to 64 MiB) and
a `.frame.json` containing exactly `source`, `target`, `case`, `width` and `height`.
Use the plan digest and native pixel dimensions. Supply the entire viewport, at least
64 pixels on each side to fit the mark frame. Use the same logical viewport for the observation
and its capture. Both axes must have the same native scale of at least 1×, allowing pixel rounding. For the 2× and 3× inbox cases also
include `text` and `icon` arrays with the four logical coordinates described above.
The detail check requires variation across at least 1% of each sampled region and at least three distinct logical pixels. It is a heuristic. Always inspect the original.
The compact and regular inbox cases require 1× captures of 320 × 568 and 390 × 844 pixels respectively. The 3× check also loads the 2× capture.

Run `contribute.py draft --compare --artifacts PLAN` in place of the draft command.
Each exact frame comparison and trace digest populates the corresponding draft fields.
A mismatch, linked input or duplicate trace stops creation. Run
`contribute.py check PLAN` after completing the draft. It always repeats the artifact checks.
QA must verify the origin of the references and traces, inspect their contents and
complete all outcomes, delivery checks and measurements independently.

### Voice, video and follow-ups

Generate the synthetic input with `python3 -I -B waveform.py irregular.pcm` in the private folder.
Play the 16 kHz mono signed little-endian 16-bit samples through the test input. Stall the render
thread for 260 ms across window 13 without stopping capture. For `flow.visual-voice-signal`
store the private `.trace` as UTF-8 JSON with `source`, `target`, `case`, `levels` and the run events.
Record 40 consecutive 80 ms readings from the consumer in thousandths (50 to 1000).
The verifier checks them against the signal, including all 15 quiet windows. A replay of the
source itself is not a measurement. Inspect the rendered bars and the reset after each stop and
cancel. Measure the 12-point gap between the mark frame and timer, and 56 and 44 point peak
heights with a full-scale input in regular and compact mode.

For narration check the streams of the received movie and play both that track and the separate
note. For limits, retain the negotiated limits, playable durations, source and transferred sizes,
authentication and envelope bytes, decoded attachments and balance deltas. Replay one delivery
of each task. Compare the three follow-up states against iOS at each scale, including the
outer columns of both rounded ends, the disabled label and the arrow.

## Verify in CI

Use a fresh, isolated runner for each job. The workflow loads the tools from the trusted base
and calls `runtime.py --base "$base" --drivers /opt/wink/parity` from the SDK root. A local
rehearsal can use another absolute directory. Only approved workflows may access these runners.
Keep credentials, writable caches and the controller filesystem away from the test guests.

Provide one executable per target under the drivers directory. A driver receives the absolute
checkout path, the absolute plan path and its target ID, in that order. Build the staged source in
a disposable guest. Run every planned case. Export the private observations, captures, traces and
frame metadata described above to the job's temporary working directory. Write
`<target>.result.json` there using the target entry in the draft schema. The controller computes
`visual`, `trace` and `equivalence` from the originals. Record the approved iOS reference ID for
each peer case. Exit nonzero on any failure. Missing drivers or incomplete observations block CI.

Keep approved frames under `references/` in the drivers directory as
`<target>__<case>.reference.rgba`. Mount them read-only. The controller supplies these files
after collection. Store each build, the four native evidence bundles and the three traces per
delivery scenario as `<sha256>.artifact` beside the plan. Use a single regular file per digest.
CI hashes the files again and compares every frame and functional observation.

For local verification of a complete collection, use the same tools and plan as above.

```sh
python3 -I -B "$review_dir/gate.py" verify --all --base "$base" --plan "$review_dir/plan.json"
```

The verifier reconstructs the full plan from the index. It rejects a different source, partial
coverage, missing artifacts and altered bytes. Only the controlled job establishes provenance.
Do not upload the directory or publish its raw contents in the job log.

## Layout, colour and lifecycle checks

The reviewer runs the measured visual cases in `ui/parity/flows.json` on each target.
Record the viewport, scale and text settings with the trace. Derive bounds from the
rendered controls and confirm them against the captured frame. Count an overlap if
the caret, selected text or last glyph touches the counter. Record the scroll anchor
as a message identifier plus its offset in physical pixels, after motion settles.
Keep the same viewport and font size for both readings.

Use four opaque sRGB swatches (#42566E, #FF4182, #F4F1ED and #15161B) on a lossless
test image, with an unscaled 16 by 16 physical pixel interior per swatch away from
controls. Compare in sRGB after decoding the capture's colour profile. Count a swatch
as changed if any interior RGB byte differs. For playback, collect frame and time
evidence for clip B in both runs. An open window alone does not count. Use disposable
synthetic pairings and silent fixtures. Never replace a personal pairing for this check.

Use the trusted revision of `scripts/parity/swatches.py` for the colour test.
Run `python3 -I -B swatches.py generate fixture.png` in the private review folder.
Send that PNG through the ordinary attachment flow. Capture the displayed image
at 1:1, convert to sRGB RGBA8 and crop the 64 by 64 pixels without resampling.
Run `python3 -I -B swatches.py check crop.rgba`. This checks the four interiors
only. Also verify the second attachment and restored input in the host trace.
The crop never replaces a full reference comparison with `pixels.py`.


### Partial collection

Run the audit during collection. Its JSON lists per-target counts and every
case needing attention. Restore missing or invalid iOS observations before retrying
blocked peers. A mismatch reports the first differing field without exposing text or
effects. Exit status 1 indicates gaps or a command error. Check that the report parsed
and matches the intended source. A clean audit covers structured observations only.
Pixel evidence, delivery traces, package validation and runtime verification
are still required. The audit never creates or modifies a review.
