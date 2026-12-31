# Contributing to Wink

Thank you for helping. Fixes, tests and documentation are welcome. Fork the repository to prepare
your change, then open a pull request here.

Every pull request follows the [SDK integration contract](docs/PARITY.md). If you are adding a
frontend, start with [SDK parity](#sdk-parity) before writing the adapter. Use synthetic data.
Keep recordings, raw traces, user projects and credentials out of Git and the pull request.

1. For anything larger than a small fix, open an issue first so we can agree on the approach.
2. Keep each pull request to one change, and add a test when behaviour changes.
3. Run `swift test` for the Swift package. For the web packages you need Node 24 or later and Chrome: in `web/`,
   run `npm ci` and `npm test`. After `npx playwright install firefox webkit`, the tests run in those browsers too.
4. Check the [style](#style) of what you changed.
5. Fill in the template that appears when you open the pull request.
6. Tick the box that accepts the [contributor agreement](CLA.md). We can't merge a pull request without it.

You keep the copyright of what you write. The agreement lets Wink include it in both the free and the paid licenses.

## SDK parity

### Adding a frontend

1. List supported hosts and runtime variants in the issue. [Register the integration](docs/PARITY.md#add-an-integration)
   in [targets.json](ui/parity/targets.json) and add its runner. Map every [control](ui/parity/controls.json)
   and [flow](ui/parity/flows.json) to a user action and an observable result. Extend the shared cases
   for new features. Include a regression that fails before the change.
2. Stage the complete proposed merge in a disposable checkout. Set `PARITY_BASE` to the current
   base commit of the upstream pull request. A fork's default branch may differ. Run from the root.

   ```sh
   python3 -I -B scripts/parity/gate.py plan --base "$PARITY_BASE"
   python3 -I -B scripts/parity/checklist.py --base "$PARITY_BASE"
   python3 -I -B scripts/parity/checklist.py --base "$PARITY_BASE" --target html-chrome
   python3 -I -B -m unittest discover -s scripts/parity -p 'test_*.py'
   ```

   Capture the inbox at 1×, 2× and 3× on each target. Compare the native text and icon regions
   [at each density](scripts/parity/PROOF.md#check-high-density-text-and-icons) before submitting evidence.

   Replace `html-chrome` with the registered target ID to print its actions, expected results and
   required evidence. The checklist is a plan. CI verifies the observations against the tested source.

3. Check that the plan lists every intended target. Run the [automated checks](docs/PARITY.md#repeat-the-automated-checks)
   and exercise **every case on every listed target**, including existing consumers. Reset the isolated
   fixture between trials. For example, for `control.send`, check the UI and confirm what arrived at the
   receiver. Record the actual development and distribution packages and check release exclusion.
   For [native integrations](docs/PARITY.md#native-integrations), verify the UI runs inside the host.
4. Run the [runtime checks](scripts/parity/PROOF.md) for the exact source digest. For each visible state,
   compare the new frontend side by side with the approved `ios-phone` reference for the same case.
   For each other target, record that reference hash in `iosReference`. Match the fixture, locale,
   appearance and text scale. Check icons, labels,
   spacing, focus, feedback and host margins. Record both reference IDs and any differences. QA must
   approve the equivalent layout independently. Run the [pixel comparison](scripts/parity/PROOF.md#compare-each-visible-state)
   against the approved reference for that target and environment. Never resize an iOS frame to make it fit.
5. [Compare the observations as a batch](scripts/parity/PROOF.md#compare-all-observations) with
   `contribute.py draft --compare --artifacts` and recheck the complete report with `contribute.py check`.
   During collection, run `contribute.py audit /private/plan.json` for a JSON list of gaps by target and case.
   The final check always compares [raw frames and traces](scripts/parity/PROOF.md#collect-frames-and-traces-automatically).
   Inspect [high-density text and icons](scripts/parity/PROOF.md#check-high-density-text-and-icons)
   on each host. For a flow without visible Wink controls compare the resulting host state.
6. Report the planned and passing counts, failures and gaps in the pull request. Keep it pending if
   a feature, target, reference, runner or runtime result is missing. Repeat the checks if the merge result changes.

## Style

These commands must find nothing, and the second of each pair corrects what it safely can:

```sh
# Swift, in the root folder
xcrun swift-format lint --parallel --recursive --strict Package.swift ios/Sources ios/Tests scripts
xcrun swift-format format --parallel --recursive --in-place Package.swift ios/Sources ios/Tests scripts

# The web, in web/
npm run lint
npm run lint -- --write
```

- A line has at most 140 characters, and a function at most 140 lines. A file has no limit, but each concern goes in an
  extension or a file of its own.
- Names are whole words that say what a thing is for: `isPaired`, not `p`.
- A condition with several parts gets a name. So does the result of `try?`, before anything is compared with it.
- A comment says why, not what the next line does.

<!-- Temporary check of the contributor agreement policy. -->
