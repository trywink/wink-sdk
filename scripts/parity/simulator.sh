#!/bin/bash
# Keep the time-sensitive cancellation and expiry tests away from concurrent
# encoding and key generation. Both phases use the same simulator build.
set -euo pipefail
device=${1:?simulator name}
shift
# Hosted images sometimes have no pre-created devices. Use the same model
# and Xcode's default runtime for both phases, even on a fresh machine.
udid=$(xcrun simctl create "Wink $device" "$device")
trap 'xcrun simctl delete "$udid"' EXIT
common=(-scheme Wink-Package -destination "platform=iOS Simulator,id=$udid" -destination-timeout 120 -collect-test-diagnostics never)
timed=(CaptureTransferTests PairingLinkTests)
exclude=()
include=()
for suite in "${timed[@]}"; do
  exclude+=("-skip-testing:WinkTests/$suite")
  include+=("-only-testing:WinkTests/$suite")
done

results=$(mktemp -d)
xcodebuild test "${common[@]}" "$@" -parallel-testing-enabled YES -parallel-testing-worker-count 1 \
  "${exclude[@]}" -resultBundlePath "$results/parallel.xcresult"
xcodebuild test-without-building "${common[@]}" -parallel-testing-enabled NO \
  "${include[@]}" -resultBundlePath "$results/serial.xcresult"

# An unmatched Xcode filter can succeed without running any tests.
for phase in parallel serial; do
  xcrun xcresulttool get test-results tests --path "$results/$phase.xcresult" > "$results/$phase.json"
done
python3 -I - "$results" "$device" "${timed[@]}" <<'PY'
import json
from pathlib import Path
import sys

seen = set()
logical = set()

def cases(nodes, parent=None):
    for node in nodes:
        if node["nodeType"] in ("Test Case", "Arguments"):
            # Xcode 26 can omit nodeIdentifierURL. Argument labels are scoped
            # to their test, so the same value in two methods stays distinct.
            case = node["nodeType"] == "Test Case"
            key = node["nodeIdentifier"] if case else (parent, node["name"])
            identifier = node.get("nodeIdentifierURL", key)
            if not identifier or identifier in seen or key in logical:
                raise SystemExit(f"Duplicate or empty identifier: {identifier}")
            seen.add(identifier)
            logical.add(key)
            if node.get("result") != "Passed":
                raise SystemExit(f"Unsuccessful case: {node['name']}")
            if case:
                yield key
        yield from cases(node.get("children", []), node.get("nodeIdentifier", parent))

def inventory(phase):
    data = json.loads((Path(sys.argv[1]) / (phase + ".json")).read_text())
    before = len(seen)
    names = list(cases(data["testNodes"]))
    arguments = len(seen) - before - len(names)
    if arguments < {"parallel": 199, "serial": 6}[phase]:
        raise SystemExit(f"Missing parameterized cases in {phase}: {arguments}")
    print(f"{phase}: {len(names)} cases")
    return names

concurrent, isolated = inventory("parallel"), inventory("serial")
required = {
    "CaptureTransferTests/aCaptureCancelledHalfWayLeavesNothing()",
    "PairingLinkTests/aCodeThatExpiresWithTheNumberInSight()",
    "PairingLinkTests/aCodeThatExpiresWhileTheRelayAnswersOrTheComputerIsAwaited()",
}
# Floors from the full unpartitioned suites. New cases may be added freely.
minimum = {"iPhone 17": 411, "iPad (A16)": 372}[sys.argv[2]]
if len(concurrent) < minimum or len(isolated) < 17:
    raise SystemExit("Incomplete simulator test inventory")
if not required <= set(isolated):
    raise SystemExit(f"Missing timing checks: {required - set(isolated)}")
parallel = {name.split("/")[0] for name in concurrent}
serial = {name.split("/")[0] for name in isolated}
if not parallel or parallel & serial or serial != set(sys.argv[3:]):
    raise SystemExit(f"Invalid simulator test split: {parallel & serial=}, {serial=}")
PY
