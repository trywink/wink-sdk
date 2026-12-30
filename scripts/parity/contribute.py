"""Prepare or check a runtime review beside an external gate.py plan."""

import argparse
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import re
import sys

# Use the verifier distributed beside this tool, including when run with python -I.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import equivalence
import proof
import pixels
import waveform


def observation(case, inputs):
    row = {
        "result": "", "observed": "", "trace": "",
        "visual": {"width": 0, "height": 0, "reference": "", "capture": ""},
        "equivalence": {"behavior": "", "appearance": ""},
    }
    if case == proof.COUNTER:
        fields = ("left", "unit", "number", "unchanged", "sendEnabled")
        row["composers"] = {composer: {key: dict.fromkeys(fields) for key in inputs} for composer in proof.COMPOSERS}
    if case in proof.MEASUREMENTS:
        row["measurements"] = dict.fromkeys(proof.MEASUREMENTS[case])
    return row


def draft(plan, inputs):
    targets = {}
    for name in plan["targets"]:
        delivery = {"target": name, "source": plan["source"], "identity": "", "build": "", "execution": ""}
        for scenario, fields in proof.DELIVERY.items():
            row = delivery[scenario] = dict.fromkeys((*proof.DELIVERY_TRACES, *fields))
            if scenario != "mediaRetry":
                row.update(committedCursor=None, restoredCursor=None, cursor=None, nextReply=None,
                           deliveries=None, duplicateRejections=None)
        target = targets[name] = {
            "identity": "", "osVersion": "", "environment": "", "build": "", "delivery": delivery,
            "observations": {case: observation(case, inputs) for case in plan["cases"]},
        }
        if name != "ios-phone":
            for item in target["observations"].values():
                item["iosReference"] = ""
        if name in plan["native"]:
            target["native"] = {
                "surface": "", "externalUI": None, "webRuntime": None, "surfaceTrace": "",
                "processTrace": "", "buildInventory": "", "releaseInventory": "",
            }
    return {"version": plan["version"], "source": plan["source"], "reviewer": "", "targets": targets}


def comparison_targets(plan):
    # The plan is external input. Never allow a path component, including on an invalid plan.
    for key in (*plan["targets"], *plan["cases"]):
        if not re.fullmatch(r"[a-z0-9]+(?:[.-][a-z0-9]+)*", key):
            raise ValueError("Invalid observation identifier")
    peers = [name for name in plan["targets"] if name != "ios-phone"]
    if not peers:
        raise ValueError("Comparison needs at least one target besides iOS")
    return peers


def artifacts(directory, plan, name, case):
    stem = f"{name}__{case}"
    metadata = read(directory, stem + ".frame.json")
    dense = case in (proof.HIDPI, proof.TRIPLE)
    fields = {"source", "target", "case", "width", "height"}
    if dense:
        fields.update(("text", "icon"))
    if not isinstance(metadata, dict) or set(metadata) != fields:
        raise ValueError("Invalid frame metadata")
    if (metadata["source"], metadata["target"], metadata["case"]) != (plan["source"], name, case):
        raise ValueError("Stale or mislabelled frame")
    width, height = metadata["width"], metadata["height"]
    proof.check_frame_size(case, width, height, stem)
    _, observed = equivalence._read(stem + ".json", "viewport", directory)
    if not isinstance(observed, dict):
        raise ValueError("Missing viewport observation")
    proof.check_viewport(width, height, observed.get("width"), observed.get("height"), stem)
    args = {}
    if dense:
        args.update(one_x=f"{name}__flow.visual-inbox-compact.rgba",
                    text=metadata["text"], icon=metadata["icon"])
        if case == proof.TRIPLE:
            args["two_x"] = f"{name}__{proof.HIDPI}.rgba"

    def load(filename, size):
        return pixels.validate_frame(proof._read_file(directory, filename, size), size)

    visual = pixels.compare_frames(load, stem + ".reference.rgba", stem + ".rgba", width, height, **args)
    raw = proof._read_file(directory, stem + ".trace", 64 * 1024 * 1024)
    if case == waveform.CASE:
        try:
            values = json.loads(raw.decode("utf-8"), object_pairs_hook=equivalence._unique)
        except (ValueError, RecursionError):
            raise ValueError("Malformed voice trace") from None
        if not isinstance(values, dict) or any(values.get(k) != v for k, v in
                                               (("source", plan["source"]), ("case", case), ("target", name))):
            raise ValueError("Wrong voice trace binding")
        waveform.check(values.get("levels"))
    trace = hashlib.sha256(raw).hexdigest()
    return dict(visual=visual, trace=trace)


def collect(directory, plan, review, *, fill):
    seen = set()
    for name in plan["targets"]:
        for case in plan["cases"]:
            values = artifacts(directory, plan, name, case)
            if values["trace"] in seen:
                raise ValueError(f"Reused trace for {name} / {case}")
            seen.add(values["trace"])
            row = review["targets"][name]["observations"][case]
            if fill:
                row.update(values)
            elif any(row[key] != value for key, value in values.items()):
                raise ValueError(f"Artifacts changed for {name} / {case}")


def audit(directory, plan):
    peers = comparison_targets(plan)
    issues = []
    counts = {}
    for case in plan["cases"]:
        baseline = None
        for name in ["ios-phone", *peers]:
            reference = name == "ios-phone"
            label = "reference" if reference else "candidate"
            filename = f"{name}__{case}.json"
            status = "reference" if reference else "matched"
            reason = ""
            try:
                os.stat(filename, dir_fd=directory, follow_symlinks=False)
                identity, doc = equivalence._read(filename, label, directory)
                equivalence._validate(doc, label)
                for field, expected in (("source", plan["source"]), ("case", case), ("target", name)):
                    if doc[field] != expected:
                        raise ValueError(f"Wrong {field}")
            except FileNotFoundError:
                status = "missing"
            except (ValueError, OSError) as error:
                status = "invalid"
                reason = str(error) if isinstance(error, ValueError) else "Unreadable observation"
            else:
                if reference:
                    baseline = identity, doc
                elif baseline is None:
                    status = "blocked-ios"
                elif identity == baseline[0]:
                    status, reason = "invalid", "Shared reference file"
                else:
                    try:
                        for field in (*equivalence._BINDING, "steps"):
                            equivalence._match(baseline[1][field], doc[field], field)
                    except ValueError as error:
                        status, reason = "mismatch", str(error)
            row = counts.setdefault(name, {})
            row[status] = row.get(status, 0) + 1
            if status not in ("reference", "matched"):
                issues.append(dict(target=name, case=case, status=status, reason=reason))
    print(json.dumps(dict(source=plan["source"], counts=counts, issues=issues)))
    if issues:
        sys.exit(1)


def compare_all(directory, plan, review, *, fill):
    peers = comparison_targets(plan)
    for case in plan["cases"]:
        baseline = None
        for name in peers:
            try:
                pair = equivalence.compare(
                    f"ios-phone__{case}.json", f"{name}__{case}.json", directory=directory,
                    expected={"source": plan["source"], "target": name, "case": case},
                )
            except ValueError as error:
                raise ValueError(f"{name} / {case} — {error}") from None
            if baseline is not None and pair != baseline:
                raise ValueError(f"iOS reference changed while comparing {case}")
            baseline = pair
        for name in plan["targets"]:
            item = review["targets"][name]["observations"][case]
            if fill:
                item["equivalence"] = baseline
            elif item["equivalence"] != baseline:
                raise ValueError(f"Observation digest changed for {name} / {case}")


def create(directory, documents):
    # Reserve all names exclusively before writing any document. Remove only files we created on failure.
    with ExitStack() as cleanup, ExitStack() as files:
        pending = []
        for name, document in documents.items():
            fd = os.open(name, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=directory)
            cleanup.callback(os.unlink, name, dir_fd=directory)
            pending.append((files.enter_context(os.fdopen(fd, "w", encoding="utf-8")), document))
        for stream, document in pending:
            json.dump(document, stream, separators=(",", ":"))
            stream.write("\n")
        files.close()
        cleanup.pop_all()


def read(directory, name):
    raw = proof._read_file(directory, name, 8 * 1024 * 1024)
    return json.loads(raw.decode("utf-8"), object_pairs_hook=proof._unique_object, parse_constant=proof._invalid_constant)


def coverage(plan, review):
    def mapping(value):
        return value if isinstance(value, dict) else {}

    cases = plan["cases"]
    targets = mapping(mapping(review).get("targets"))
    print(f"Draft for {plan['source']} — {len(plan['targets'])} targets × {len(cases)} cases.")
    print("Reported runtime results by target (unverified)")
    for name in plan["targets"]:
        rows = mapping(mapping(targets.get(name)).get("observations"))
        count = sum(mapping(rows.get(case)).get("result") == "runtime-pass" for case in cases)
        print(f"  {name}  {count}/{len(cases)}")


def check(path, candidate=None):
    """Recompute this run's evidence using the trusted verifier and candidate plan."""
    with proof.private_directory(path.parent) as directory:
        plan = read(directory, path.name)
        proof._check_plan(plan)
        if candidate is not None and candidate != plan:
            raise ValueError("External plan does not match the complete candidate matrix")
        review = proof.read_review(directory, plan, report=coverage if candidate is None else None)
        if proof.COUNTER in plan["cases"]:
            if read(directory, "inputs.json") != {key: text for key, text, _ in proof.counter_inputs()}:
                raise ValueError("Counter inputs changed")
        compare_all(directory, plan, review, fill=False)
        collect(directory, plan, review, fill=False)
        proof.check_artifacts(directory, review)
        return plan, review


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("draft", "check", "audit"))
    parser.add_argument("plan", type=Path, help="plan.json from gate.py in a private folder outside the checkout")
    parser.add_argument("--compare", action="store_true", help="populate draft equivalence from private observations")
    parser.add_argument("--artifacts", action="store_true", help="compare private frames and hash runtime traces")
    args = parser.parse_args()
    if args.artifacts and (args.command == "audit" or (args.command == "draft" and not args.compare)):
        parser.error("--artifacts requires draft --compare or check")
    if args.compare and args.command != "draft":
        parser.error("--compare applies only to draft")
    if args.command == "check":
        check(args.plan)
        print("Runtime evidence matches this plan.")
        return
    folder = args.plan.parent
    with proof.private_directory(folder) as directory:
        plan = read(directory, args.plan.name)
        proof._check_plan(plan)
        if args.command == "audit":
            audit(directory, plan)
        elif args.command == "draft":
            inputs = {key: text for key, text, _ in proof.counter_inputs()}
            review = draft(plan, inputs)
            if args.compare:
                compare_all(directory, plan, review, fill=True)
            if args.artifacts:
                collect(directory, plan, review, fill=True)
            create(directory, {"review.json": review, "inputs.json": inputs})
            coverage(plan, review)
            print(f"Created review.json and inputs.json in {folder}. Complete the draft with measured runtime results.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, RecursionError, OSError) as error:
        sys.exit(f"Runtime review failed: {error}")
