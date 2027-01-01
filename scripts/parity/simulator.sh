#!/bin/bash
# Keep the time-sensitive cancellation and expiry tests away from concurrent
# encoding and key generation. Both phases use the same simulator build.
set -euo pipefail
device=${1:?simulator name}
shift
# Hosted images sometimes have no pre-created devices. Use the same model
# and Xcode's default runtime for both phases, even on a fresh machine.
# Bound the phase itself: -destination-timeout only covers device selection.
bounded() {
  python3 -I - "$@" <<'PYTHON'
import subprocess
import sys
import time

phase, seconds, *command = sys.argv[1:]
start = time.monotonic()
print(f"Starting {phase} (limit {seconds}s)", flush=True)
try:
    result = subprocess.run(command, timeout=int(seconds))
except subprocess.TimeoutExpired:
    print(f"::error::{phase} timed out after {seconds}s", flush=True)
    sys.exit(124)
print(f"{phase} finished in {time.monotonic() - start:.1f}s", flush=True)
sys.exit(result.returncode)
PYTHON
}

workers=(-parallel-testing-enabled YES -parallel-testing-worker-count 1)
udid=$(xcrun simctl create "Wink $device" "$device")
trap 'xcrun simctl delete "$udid"' EXIT
if [[ $device == "iPad (A16)" ]]; then
  # Run on the booted tablet directly. A parallel worker can launch a second simulator.
  workers=(-parallel-testing-enabled NO)
  if ! bounded "iPad boot" 180 xcrun simctl bootstatus "$udid" -b; then
    echo "::warning::Retrying iPad startup on a fresh device"
    xcrun simctl delete "$udid"
    udid=$(xcrun simctl create "Wink $device" "$device")
    bounded "iPad boot retry" 180 xcrun simctl bootstatus "$udid" -b
  fi
fi
common=(-scheme Wink-Package -destination "platform=iOS Simulator,id=$udid" -destination-timeout 120 -collect-test-diagnostics never)
timed=(CaptureTransferTests PairingLinkTests)
exclude=()
include=()
for suite in "${timed[@]}"; do
  exclude+=("-skip-testing:WinkTests/$suite")
  include+=("-only-testing:WinkTests/$suite")
done

results=$(mktemp -d)
run_phase() {
  local phase=$1 seconds=$2
  shift 2
  if [[ $device == "iPad (A16)" ]]; then bounded "$phase" "$seconds" "$@"; else "$@"; fi
}
run_phase "iPad build and test" 1500 xcodebuild test "${common[@]}" "$@" "${workers[@]}" \
  "${exclude[@]}" -resultBundlePath "$results/parallel.xcresult"
run_phase "iPad timing tests" 420 xcodebuild test-without-building "${common[@]}" -parallel-testing-enabled NO \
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
