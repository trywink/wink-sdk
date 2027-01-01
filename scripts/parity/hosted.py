"""Run portable PR regressions. Device certification stays in the private lab."""
from pathlib import Path
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
CRITICAL = ROOT / "scripts/parity/critical"
WEB = ROOT / "web/packages/web/test"
SUITES = (
    ROOT / "scripts/engine-client/webgl/client.test.mjs",
    WEB / "transport-unit.mjs",
    WEB / "origin.mjs",
    WEB / "voice-note.mjs",
    WEB / "conversation-room.mjs",
)


def suites():
    extra = sorted(CRITICAL.rglob("*.test.mjs"))
    if not extra:
        raise ValueError("Missing critical regression suite")
    return [*SUITES, *extra]


def summary(tap):
    counts = dict(re.findall(r"^# (pass|fail|cancelled|skipped|todo) (\d+)\s*$", tap, re.M))
    if set(counts) != {"pass", "fail", "cancelled", "skipped", "todo"} or not int(counts["pass"]):
        raise ValueError("Missing test results")
    if any(int(counts[key]) for key in counts if key != "pass"):
        raise ValueError("Incomplete critical coverage")
    return int(counts["pass"])


if __name__ == "__main__":
    start = time.monotonic()
    files = [str(p.relative_to(ROOT)) for p in suites()]
    print("Required suites", *files, sep="\n", flush=True)
    test = subprocess.run(["node", "--test", "--test-concurrency=2", "--test-reporter=tap", *files],
                          cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=480)
    print(test.stdout, flush=True)
    if test.returncode:
        sys.exit(test.returncode)
    print(f"Passed {summary(test.stdout)} checks in {time.monotonic() - start:.1f}s")
