"""Run device collectors and verify one complete matrix in a private CI workspace."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import contribute
import proof


def run(base, drivers):
    gate = [sys.executable, "-I", "-B", str(TOOLS / "gate.py")]
    flags = ["--base", base, "--all"]
    plan = json.loads(subprocess.check_output([*gate, "plan", *flags]))
    proof._check_plan(plan)
    contribute.comparison_targets(plan)
    source = Path.cwd()
    drivers = drivers.resolve(strict=True)
    if drivers.is_relative_to(source) or (drivers / "references").is_symlink():
        raise ValueError("Keep collectors outside the candidate")
    missing = [target for target in plan["targets"]
               if not (drivers / target).is_file() or not os.access(drivers / target, os.X_OK)]
    if missing:
        raise ValueError("Missing runtime collectors: " + ", ".join(missing))

    with tempfile.TemporaryDirectory(prefix="wink-runtime-") as tmp:
        folder = Path(tmp).resolve()
        path = folder / "plan.json"
        with proof.private_directory(folder) as directory:
            path.write_text(json.dumps(plan), encoding="utf-8")
            inputs = {key: text for key, text, _ in proof.counter_inputs()}
            contribute.create(directory, {"inputs.json": inputs})
            review = contribute.draft(plan, inputs)
            review["reviewer"] = "CI " + os.environ.get("GITHUB_RUN_ID", "local")
            for target in plan["targets"]:
                # These programs belong to the runner. They launch the candidate only in isolated guests.
                print(f"Collecting {target}", flush=True)
                subprocess.run([drivers / target, source, path, target], cwd=folder, check=True,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                review["targets"][target] = contribute.read(directory, target + ".result.json")
            # A guest cannot supply its own baseline. Never overwrite a collector's file or link.
            with proof.private_directory(drivers / "references") as references:
                for target in plan["targets"]:
                    for case in plan["cases"]:
                        name = f"{target}__{case}.reference.rgba"
                        data = proof._read_file(references, name, 33554432 * 4)
                        with (folder / name).open("xb") as stream:
                            stream.write(data)
            contribute.compare_all(directory, plan, review, fill=True)
            contribute.collect(directory, plan, review, fill=True)
            contribute.create(directory, {"review.json": review})
        subprocess.run([*gate, "verify", *flags, "--plan", path], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--drivers", required=True, type=Path)
    args = parser.parse_args()
    try:
        run(args.base, args.drivers)
    except (ValueError, KeyError, TypeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Runtime collection failed: {error}")
