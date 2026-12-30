"""List the runtime work for a staged SDK candidate. This command never certifies a result."""
import argparse
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gate
import proof


def checklist(plan, target, scenarios):
    if target not in plan["targets"]:
        raise ValueError(f"Unknown or absent target: {target}")
    for case in plan["cases"]:
        scenario = scenarios[case]
        checks = ["runtime trace", "approved target pixels", "iOS behavior and appearance"]
        if case == proof.HIDPI:
            checks.append("1× and 2× text and icon detail")
        if case == proof.TRIPLE:
            checks.append("3× text and icon detail against both 1× and 2×")
        if target != "ios-phone":
            checks.append("approved ios-phone reference")
        if case in proof.MEASUREMENTS:
            checks.append("measured outcomes")
        if case == proof.COUNTER:
            checks.append("both composers")
        yield f"[ ] {case} ({', '.join(checks)})\n    {scenario['action']}\n    Expect {scenario['expect']}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, help="trusted base ref or commit")
    parser.add_argument("--target", help="print the individual checks for one target")
    args = parser.parse_args()
    plan = gate.plan(args.base, False)
    scenarios = gate.rows("", gate.CONTROLS, "control.") | gate.rows("", gate.FLOWS, "flow.")
    print(f"Planned only | source {plan['source']} | policy {plan['version']}")
    if args.target:
        print(f"{args.target}: also record delivery, host lifecycle and package evidence as described in PROOF.md.")
        for item in checklist(plan, args.target, scenarios):
            print(item)
        return
    cases = plan["cases"]
    for name in plan["targets"]:
        visual = len(cases)
        print(f"{name}: {len(cases)} runtime cases, {visual} visual checks")
    print(f"{len(cases) * len(plan['targets'])} required case/target pairs. No tests have run.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Cannot prepare checklist: {error}")
