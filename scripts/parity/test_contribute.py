"""Exercise draft preparation with a disposable external review folder."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import equivalence
import proof
from test_proof import digest, target


class ContributionTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.plan = {
            "version": 8, "source": digest("candidate"),
            "targets": ["ios-phone", "html-chrome", "additional-frontend"],
            "cases": ["flow.offline", proof.COUNTER, *proof.MEASUREMENTS, "flow.additional"],
            "native": {"ios-phone": "apple-native", "additional-frontend": "host-native"},
        }
        self.path = self.directory / "plan.json"
        self.path.write_text(json.dumps(self.plan))
        self.review = self.directory / "review.json"
        self.inputs = self.directory / "inputs.json"

    def run_tool(self, command, status=0, plan=None, compare=False, artifacts=False):
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(Path(__file__).with_name("contribute.py").resolve()), command,
             str(plan or self.path), *(["--compare"] if compare else []), *(["--artifacts"] if artifacts else [])],
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(result.returncode, status, result.stdout + result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        return result

    def test_audit_collects_all_failures_without_writing_a_review(self):
        self.record(self.plan)
        self.assertEqual([], json.loads(self.run_tool("audit").stdout)["issues"])
        (self.directory / "ios-phone__flow.offline.json").unlink()
        path = self.directory / "html-chrome__flow.offline.json"
        path.write_text("{}")
        path = self.directory / "additional-frontend__flow.additional.json"
        data = json.loads(path.read_bytes())
        data["steps"][0]["effects"] = ["private value"]
        path.write_text(json.dumps(data))
        result = self.run_tool("audit", 1)
        self.assertNotIn("private value", result.stdout)
        issues = json.loads(result.stdout)["issues"]
        self.assertCountEqual([i["status"] for i in issues], ["missing", "invalid", "blocked-ios", "mismatch"])
        self.assertFalse(self.review.exists())
        self.assertFalse(self.inputs.exists())

    def test_collect_private_frames_and_traces_before_creating_draft(self):
        plan = dict(self.plan, cases=["flow.offline"])
        self.path.write_text(json.dumps(plan))
        self.record(plan)
        frame = bytes([7, 4, 9, 255, 201, 111, 61, 255]) * (320 * 568 // 2)
        for target in plan["targets"]:
            stem = target + "__flow.offline"
            metadata = dict(source=plan["source"], target=target, case="flow.offline", width=320, height=568)
            (self.directory / (stem + ".frame.json")).write_text(json.dumps(metadata))
            (self.directory / (stem + ".trace")).write_text(target)
            (self.directory / (stem + ".reference.rgba")).write_bytes(frame)
            capture = self.directory / (stem + ".rgba")
            capture.write_bytes(frame)
        for w, h in ((2, 1), (160, 284), (568, 320), (320, 570)):
            meta = self.directory / (stem + ".frame.json")
            meta.write_text(json.dumps(dict(metadata, width=w, height=h)))
            tiny = frame[:w * h * 4]
            for suffix in (".reference.rgba", ".rgba"):
                (self.directory / (stem + suffix)).write_bytes(tiny)
            failure = self.run_tool("draft", 1, compare=True, artifacts=True)
            self.assertIn("viewport", failure.stderr)
        meta.write_text(json.dumps(metadata))
        (self.directory / (stem + ".reference.rgba")).write_bytes(frame)
        capture.write_bytes(frame[:-1] + b"x")
        self.run_tool("draft", 1, compare=True, artifacts=True)
        self.assertFalse(self.review.exists())
        capture.write_bytes(frame)
        trace = self.directory / (stem + ".trace")
        trace.write_text("ios-phone")
        self.run_tool("draft", 1, compare=True, artifacts=True)
        trace.unlink()
        trace.symlink_to(capture)
        self.run_tool("draft", 1, compare=True, artifacts=True)
        trace.unlink()
        trace.write_text(target)
        self.run_tool("draft", compare=True, artifacts=True)
        item = json.loads(self.review.read_bytes())["targets"][target]["observations"]["flow.offline"]
        self.assertEqual(item["trace"], digest(target))
        self.assertEqual(item["visual"]["width"], 320)
        self.assertEqual(item["visual"]["reference"], item["visual"]["capture"])
        self.assertEqual(item["result"], "")

    def test_meter_trace_must_follow_the_input_even_when_targets_agree(self):
        import waveform
        case = waveform.CASE
        plan = dict(self.plan, cases=[case])
        self.path.write_text(json.dumps(plan))
        self.record(plan)
        measured = [50, 50, 121, 488, 863, 595, 394, 50, 50, 755, 50, 260, 880, 554, 326, 50, 728, 511, 353, 50,
                    50, 50, 791, 655, 165, 446, 50, 566, 761, 50, 50, 395, 681, 479, 50, 50, 798, 664, 488, 50]
        for name in plan["targets"]:
            stem = name + "__" + case
            binding = dict(source=plan["source"], target=name, case=case)
            (self.directory / (stem + ".frame.json")).write_text(json.dumps(dict(binding, width=320, height=568)))
            for suffix in (".reference.rgba", ".rgba"):
                (self.directory / (stem + suffix)).write_bytes(bytes([7, 4, 9, 255, 201, 111, 61, 255]) * (320 * 568 // 2))
            trace = self.directory / (stem + ".trace")
            trace.write_text(json.dumps(dict(binding, levels=measured)))
        for bad in ([50] * 40, measured[1:] + measured[:1], measured[:12] + [50] + measured[13:], measured[:-1]):
            trace.write_text(json.dumps(dict(binding, levels=bad)))
            self.run_tool("draft", 1, compare=True, artifacts=True)
            self.assertFalse(self.review.exists())
        trace.write_text(json.dumps(dict(binding, levels=measured)))
        self.run_tool("draft", compare=True, artifacts=True)

    def test_cartesian_product_and_blank_measurements(self):
        self.run_tool("draft")
        draft = json.loads(self.review.read_bytes())
        inputs = json.loads(self.inputs.read_bytes())
        self.assertEqual(inputs, {key: text for key, text, _ in proof.counter_inputs()})
        self.assertEqual(draft["reviewer"], "")
        self.assertEqual(set(draft["targets"]), set(self.plan["targets"]))
        for name, row in draft["targets"].items():
            self.assertEqual("native" in row, name in self.plan["native"])
            self.assertEqual(row["delivery"]["target"], name)
            self.assertEqual(row["delivery"]["execution"], "")
            for scenario, fields in proof.DELIVERY.items():
                values = row["delivery"][scenario]
                self.assertTrue(set(fields).union(proof.DELIVERY_TRACES) <= values.keys())
                self.assertTrue(all(value is None for value in values.values()))
            self.assertEqual(set(row["observations"]), set(self.plan["cases"]))
            for case, observation in row["observations"].items():
                self.assertEqual("iosReference" in observation, name != "ios-phone")
                self.assertEqual(observation["result"], "")
                self.assertEqual(observation["visual"], {"width": 0, "height": 0, "reference": "", "capture": ""})
                self.assertEqual(observation["equivalence"], {"behavior": "", "appearance": ""})
                if case in proof.MEASUREMENTS:
                    self.assertEqual(observation["measurements"], dict.fromkeys(proof.MEASUREMENTS[case]))
                if case == proof.COUNTER:
                    for composer in proof.COMPOSERS:
                        readings = observation["composers"][composer]
                        self.assertEqual(readings.keys(), inputs.keys())
                        self.assertTrue(all(all(value is None for value in reading.values()) for reading in readings.values()))
        result = self.run_tool("check", 1)
        self.assertIn("reviewer", result.stderr)
        self.assertIn("additional-frontend", result.stdout)
        self.assertIn(f"0/{len(self.plan['cases'])}", result.stdout)

    def test_full_matrix_fits_verifier_limit(self):
        plan = {**self.plan, "targets": [*self.plan["targets"], *(f"extra-{i}" for i in range(29))],
                "cases": [*self.plan["cases"], *(f"flow.test-{i}" for i in range(135))]}
        self.path.write_text(json.dumps(plan))
        self.run_tool("draft")
        self.assertLess(self.review.stat().st_size, 8 * 1024 * 1024)
        self.assertEqual(len(self.review.read_bytes().splitlines()), 1)
        self.assertIn("reviewer", self.run_tool("check", 1).stderr)

    def test_existing_files_and_links_are_never_replaced(self):
        for path in (self.review, self.inputs):
            path.write_text("preserve")
            self.run_tool("draft", 1)
            self.assertEqual(path.read_text(), "preserve")
            self.assertEqual(set(self.directory.iterdir()), {path, self.path})
            path.unlink()
        self.inputs.symlink_to(self.directory / "missing")
        self.run_tool("draft", 1)
        self.assertTrue(self.inputs.is_symlink())
        self.assertFalse(self.review.exists())

    def test_checkout_and_symlink_to_checkout_are_rejected(self):
        checkout = self.directory / "sdk"
        checkout.mkdir()
        (checkout / ".git").touch()
        (checkout / "plan.json").write_bytes(self.path.read_bytes())
        alias = self.directory / "alias"
        alias.symlink_to(checkout, target_is_directory=True)
        for directory in (checkout, alias):
            self.assertIn("checkout", self.run_tool("draft", 1, directory / "plan.json").stderr)
        self.assertFalse((checkout / "review.json").exists())
        self.assertFalse((checkout / "inputs.json").exists())

    def test_duplicate_fields_and_invalid_plans(self):
        duplicate = '{"version":8,' + json.dumps(self.plan)[1:]
        repeated = {**self.plan, "cases": ["flow.test", "flow.test"]}
        for data in (duplicate, json.dumps(repeated)):
            self.path.write_text(data)
            self.assertIn("Duplicate", self.run_tool("draft", 1).stderr)
            self.assertFalse(self.review.exists())
            self.assertFalse(self.inputs.exists())

    def record(self, plan):
        for case in plan["cases"]:
            for name in plan["targets"]:
                control = dict(id="host", parent=None, role="application", text="", state="visible",
                               x=0, y=0, width=320, height=568, style="light")
                width, height = equivalence.VIEWPORTS.get(case, (320, 568))
                control.update(width=width, height=height)
                item = dict(version=1, source=plan["source"], case=case, target=name, width=width, height=height,
                            steps=[dict(action="close", effects=["host input resumed"], controls=[control])])
                (self.directory / f"{name}__{case}.json").write_text(json.dumps(item))

    def test_compare_draft_requires_all_bound_observations_and_leaves_results_blank(self):
        self.record(self.plan)
        path = self.directory / "additional-frontend__flow.additional.json"
        original = json.loads(path.read_bytes())
        path.unlink()
        self.run_tool("draft", 1, compare=True)
        for change in (dict(source=digest("stale")), dict(target="html-chrome"), dict(case="flow.offline")):
            path.write_text(json.dumps(dict(original, **change)))
            failure = self.run_tool("draft", 1, compare=True)
            self.assertIn("additional-frontend / flow.additional", failure.stderr)
            self.assertFalse(self.review.exists())
            self.assertFalse(self.inputs.exists())
        path.write_text(json.dumps(original))
        self.run_tool("draft", compare=True)
        targets = json.loads(self.review.read_bytes())["targets"]
        for case in self.plan["cases"]:
            pair = targets["ios-phone"]["observations"][case]["equivalence"]
            for name in targets:
                item = targets[name]["observations"][case]
                self.assertEqual(item["equivalence"], pair)
                self.assertTrue(all(len(value) == 64 for value in pair.values()))
                self.assertEqual(item["result"], "")
                self.assertEqual(item["visual"]["capture"], "")

    def test_compare_rejects_a_shared_but_incorrect_viewport(self):
        self.record(self.plan)
        for name in self.plan["targets"]:
            path = self.directory / f"{name}__flow.visual-inbox-regular.json"
            sample = json.loads(path.read_bytes())
            sample.update(width=44, height=44)
            sample["steps"][0]["controls"][0].update(width=44, height=44)
            path.write_text(json.dumps(sample))
        self.assertIn("viewport", self.run_tool("draft", 1, compare=True).stderr)
        self.assertFalse(self.review.exists())

    def test_check_requires_every_pair(self):
        names = ["ios-phone", "html-chrome", "extra-browser"]
        plan = {**self.plan, "native": {"ios-phone": "apple-native"}, "targets": names, "cases": ["flow.offline"]}
        self.path.write_text(json.dumps(plan))
        self.record(plan)
        for number, name in enumerate(names):
            stem = name + "__flow.offline"
            metadata = dict(source=plan["source"], target=name, case="flow.offline", width=320, height=568)
            (self.directory / (stem + ".frame.json")).write_text(json.dumps(metadata))
            (self.directory / (stem + ".trace")).write_text("execution-" + name)
            frame = bytes([number, 0, 0, 255, 40, 50, 60, 255]) * (320 * 568 // 2)
            for suffix in (".reference.rgba", ".rgba"):
                (self.directory / (stem + suffix)).write_bytes(frame)
        self.run_tool("draft", compare=True, artifacts=True)
        draft = json.loads(self.review.read_bytes())
        review = {"version": 8, "source": plan["source"], "reviewer": "fixture",
                  "targets": {name: target(name, plan["cases"]) for name in names}}
        for name, row in review["targets"].items():
            observation = row["observations"]["flow.offline"]
            for field in ("equivalence", "visual", "trace"):
                observation[field] = draft["targets"][name]["observations"]["flow.offline"][field]
            if name != "ios-phone":
                observation["iosReference"] = draft["targets"]["ios-phone"]["observations"]["flow.offline"]["visual"]["reference"]
        self.review.write_text(json.dumps(review))
        binaries = ["ios surface", "ios processes", "ios package", "ios release"]
        for name in names:
            binaries.append(name + " binary")
            binaries.extend(f"{name} {scenario} {key}" for scenario in proof.DELIVERY for key in proof.DELIVERY_TRACES)
        for text in binaries:
            (self.directory / (digest(text) + ".artifact")).write_text(text)
        output = self.run_tool("check").stdout
        self.assertIn("Runtime evidence matches this plan", output)
        self.assertIn("extra-browser  1/1", output)
        self.assertFalse((self.directory / "review.json.sig").exists())
        for text in ("ios package", "html-chrome binary", binaries[-1]):
            artifact = self.directory / (digest(text) + ".artifact")
            artifact.write_text(text + " changed")
            self.assertIn("digest mismatch", self.run_tool("check", 1).stderr)
            artifact.unlink()
            self.run_tool("check", 1)
            artifact.write_text(text)
        changed = self.directory / "extra-browser__flow.offline.rgba"
        original = changed.read_bytes()
        changed.write_bytes(original[:-1] + bytes([0]))
        self.assertIn("Visual mismatch", self.run_tool("check", 1).stderr)
        changed.write_bytes(original)
        path = self.directory / "extra-browser__flow.offline.json"
        raw = path.read_bytes()
        path.write_bytes(raw.replace(b"light", b"private-style"))
        failure = self.run_tool("check", 1)
        self.assertIn("extra-browser / flow.offline", failure.stderr)
        self.assertNotIn("private-style", failure.stderr)
        path.write_bytes(raw)
        # A changed unanimous result is still different from the one recorded in the review.
        for name in names:
            path = self.directory / f"{name}__flow.offline.json"
            path.write_bytes(path.read_bytes().replace(b"close", b"open"))
        self.assertIn("digest", self.run_tool("check", 1).stderr)
        self.record(plan)
        row = review["targets"]["extra-browser"]["observations"]
        for field in ("visual", "equivalence"):
            value = row["flow.offline"].pop(field)
            self.review.write_text(json.dumps(review))
            self.run_tool("check", 1)
            row["flow.offline"][field] = value
        row.clear()
        self.review.write_text(json.dumps(review))
        self.run_tool("check", 1)
