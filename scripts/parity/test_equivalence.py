"""Synthetic observations only. Never log QA content or private paths."""

import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from equivalence import compare


class EquivalenceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.reference = self.root / "private-reference"
        self.candidate = self.root / "private-candidate"
        host = dict(id="game", parent=None, role="host", text="", state="visible",
                    x=0, y=0, width=320, height=568, style="scene")
        mark = dict(id="mark", parent="game", role="button", text="Open", state="enabled",
                    x=2.5, y=16, width=44, height=44, style="pink")
        self.ios = dict(version=1, source="a" * 64, case="flow.visual-inbox-compact", target="ios-phone",
                        width=320, height=568, steps=[
                            dict(action="launch", effects=["load game", "show mark"], controls=[host, mark]),
                            dict(action="close SDK", effects=["hide mark"], controls=[host.copy()]),
                        ])
        self.save(self.ios)

    def test_equal_but_unrelated_actions_cannot_pass_delivery_or_consent(self):
        for case in ("control.send", "control.discard", "flow.sealed-round-trip", "flow.microphone-denied",
                     "flow.discard-before-send", "flow.weekly-quota", "flow.quota-accounting"):
            with self.subTest(case=case):
                self.ios["case"] = case
                self.save(self.ios)
                self.assertRaises(ValueError, compare, self.reference, self.candidate)

    def test_send_requires_the_one_matching_delivery_after_the_tap(self):
        self.ios.update(case="control.send")
        step = self.ios["steps"][-1]
        step.update(action="send", effects=["host.tasks=1", "host.markedCapture=1", "inbox.sameTask=1"])
        self.save(self.ios)
        compare(self.reference, self.candidate)
        step["effects"].append("host.tasks=2")
        self.save(self.ios)
        self.assertRaises(ValueError, compare, self.reference, self.candidate)

    def test_late_duplicate_delivery_fails_even_when_targets_agree(self):
        self.ios.update(case="control.send")
        step = self.ios["steps"][-1]
        step.update(action="send", effects=["host.tasks=1", "host.markedCapture=1", "inbox.sameTask=1"])
        ack = dict(step, action="ack", effects=["host.tasks=1"])
        self.ios["steps"].append(ack)
        self.save(self.ios)
        self.result()
        for conflict in ("host.tasks=2", "host.markedCapture=2", "inbox.sameTask=0"):
            ack["effects"] = [conflict]
            self.save(self.ios)
            self.assertRaises(ValueError, self.result)

    def test_discard_allows_new_content_and_one_later_text_delivery(self):
        controls = self.ios["steps"][0]["controls"]
        steps = [dict(action=action, effects=effects, controls=controls) for action, effects in (
            ("preview", ["host.tasks=0"]), ("discard", ["draft.empty=1"]), ("type", ["draft.empty=0"]),
            ("send", ["host.tasks=1", "host.newTextOnly=1", "host.files=0"]), ("ack", ["host.tasks=1"]))]
        self.ios.update(case="flow.discard-before-send", steps=steps)
        self.save(self.ios)
        self.result()
        for index in (3, 4):
            invalid = copy.deepcopy(self.ios)
            invalid["steps"][index]["effects"][0] = "host.tasks=0"
            self.save(invalid)
            self.assertRaises(ValueError, self.result)

    def test_renew_clears_both_waiting_categories(self):
        controls = self.ios["steps"][0]["controls"]
        steps = [dict(action=action, effects=effects, controls=controls) for action, effects in (
            ("exhaust-media", ["media.waiting=1", "text.delivered=1"]),
            ("exhaust-text", ["text.waiting=1", "media.delivered=1"]),
            ("renew", ["media.resumed=1", "text.resumed=1", "media.waiting=0", "text.waiting=0"]))]
        self.ios.update(case="flow.weekly-quota", steps=steps)
        self.save(self.ios)
        self.result()
        for key in ("media", "text"):
            invalid = copy.deepcopy(self.ios)
            effects = invalid["steps"][-1]["effects"]
            effects[effects.index(key + ".waiting=0")] = key + ".waiting=1"
            self.save(invalid)
            self.assertRaises(ValueError, self.result)

    def save(self, data, target="android-phone"):
        self.reference.write_text(json.dumps(data))
        self.candidate.write_text(json.dumps(dict(data, target=target), sort_keys=True))

    def result(self):
        return compare(self.reference, self.candidate)

    def cli(self):
        return subprocess.run([sys.executable, "-I", "-B", str(Path(__file__).with_name("equivalence.py").resolve()),
                               self.reference, self.candidate], cwd=self.root, capture_output=True, text=True)

    def test_isolated_cli_accepts_a_closed_sdk_with_visible_host(self):
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        values = json.loads(result.stdout)
        self.assertEqual(set(values), {"behavior", "appearance"})
        for value in values.values():
            self.assertRegex(value, r"^[0-9a-f]{64}$")
        self.assertNotEqual(values["behavior"], values["appearance"])
        self.save(self.ios, "ios-tablet")
        self.assertEqual(self.result(), values)

    def test_binding_and_projection(self):
        self.ios["case"] = "flow.unconstrained-viewport"
        self.save(self.ios)
        original = self.result()
        for key, value in (("source", "b" * 64), ("case", "control.characters-remaining"), ("width", 390), ("height", 844)):
            data = dict(self.ios, **{key: value})
            self.save(data)
            self.assertTrue(all(original[name] != digest for name, digest in self.result().items()))
            self.reference.write_text(json.dumps(self.ios))
            with self.assertRaisesRegex(ValueError, "Mismatch at " + key):
                self.result()
        for field, part in (("action", "behavior"), ("effects", "behavior"), ("controls", "appearance")):
            data = copy.deepcopy(self.ios)
            step = data["steps"][0]
            if field == "action":
                step[field] = "resume"
            elif field == "effects":
                step[field].reverse()
            else:
                step[field][1]["text"] += " "
            self.save(data)
            self.assertEqual([key for key, value in self.result().items() if value != original[key]], [part])

    def test_order_and_control_fields_are_exact(self):
        for field, value in (("role", "label"), ("text", "open"), ("parent", None), ("style", "red"),
                             ("state", "disabled"), ("width", 43), ("height", 45), ("id", "other"), ("y", 17)):
            data = copy.deepcopy(self.ios)
            data["steps"][0]["controls"][1][field] = value
            self.candidate.write_text(json.dumps(dict(data, target="unity-editor")))
            with self.assertRaisesRegex(ValueError, r"steps\[0\].controls\[1\]." + field):
                self.result()
        for sequence in ("steps", "effects", "controls"):
            data = copy.deepcopy(self.ios)
            steps = data["steps"]
            if sequence == "controls":
                steps[0]["controls"][1]["parent"] = None
                self.save(data)
            (steps if sequence == "steps" else steps[0][sequence]).reverse()
            self.candidate.write_text(json.dumps(dict(data, target="mac-catalyst")))
            with self.assertRaisesRegex(ValueError, "Mismatch at steps"):
                self.result()

    def test_fractional_points_do_not_round_to_binary_floats(self):
        original = self.result()
        raw = self.candidate.read_text()
        self.candidate.write_text(raw.replace("2.5", "25e-1").replace('"y": 16', '"y": 16.0'))
        self.assertEqual(self.result(), original)
        for token in ("2.5000000000000000000000000001", "NaN", "Infinity", "-Infinity", "1e9999999999"):
            self.candidate.write_text(raw.replace("2.5", token))
            with self.assertRaises(ValueError):
                self.result()

    def test_fixed_viewports_reject_shared_dimension_errors(self):
        for case, width, height in (("inbox-compact", 320, 568), ("inbox-regular", 390, 844),
                                    ("inbox-hidpi", 320, 568), ("inbox-3x", 320, 568), ("composer-fit", 692, 344)):
            data = copy.deepcopy(self.ios)
            data["case"] = "flow.visual-" + case
            data["width"], data["height"] = width, height
            data["steps"][0]["controls"][0].update(width=width, height=height)
            data["steps"][1]["controls"][0].update(width=width, height=height)
            self.save(data)
            self.result()
            for key in ("width", "height"):
                with self.subTest(case=case, changed=key):
                    self.save(dict(data, **{key: data[key] + 1}))
                    with self.assertRaisesRegex(ValueError, "viewport"):
                        self.result()

    def test_invalid_even_if_both_files_agree(self):
        invalid = {
            "document": {"version": [True, 1.0, 2], "source": ["0" * 64, "A" * 64, hashlib.sha256(b"").hexdigest()],
                         "case": [None, "", " "], "width": [True, 0, 320.0], "height": [None, -1], "steps": [[], {}]},
            "step": {"action": [True, " "], "effects": [[], [""], [1]], "controls": [[], None]},
            "control": {"parent": ["missing", "mark", []], "id": ["game", ""], "text": [None, False, "\ud800"],
                        "role": [""], "style": [{}], "state": [" "], "width": [0, 320], "height": [-1, 568],
                        "x": [True, -1, "2.5"], "y": [False, 568]},
        }
        for level, fields in invalid.items():
            for field, values in fields.items():
                for value in values:
                    with self.subTest(level=level, field=field, value=value):
                        data = copy.deepcopy(self.ios)
                        step = data["steps"][0]
                        obj = {"document": data, "step": step, "control": step["controls"][1]}[level]
                        obj[field] = value
                        self.save(data)
                        with self.assertRaises(ValueError):
                            self.result()

    def test_rejects_reuse_links_wrong_targets_and_empty_input(self):
        with self.assertRaises(ValueError):
            compare(self.reference, self.reference)
        self.candidate.unlink()
        self.candidate.symlink_to(self.reference)
        with self.assertRaises(ValueError):
            self.result()
        self.candidate.unlink()
        self.candidate.hardlink_to(self.reference)
        with self.assertRaises(ValueError):
            self.result()
        self.candidate.unlink()
        for target in ("ios-phone", "", None, 1):
            self.save(self.ios, target)
            with self.assertRaises(ValueError):
                self.result()
        self.save(dict(self.ios, target="ios-tablet"))
        with self.assertRaises(ValueError):
            self.result()

    def test_private_diagnostics(self):
        raw = self.candidate.read_text()
        for bad in ("", "private-value", '{"private-value":1,"private-value":2}',
                    raw.replace('"Open"', '"private-value"'), raw.replace('"style"', '"private-value"')):
            self.candidate.write_text(bad)
            result = self.cli()
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, "")
            self.assertNotIn("private-", result.stderr)
            self.assertNotIn("Traceback", result.stderr)
            if '"style"' in bad:
                self.assertIn("steps[0].controls[1].text", result.stderr)
        self.candidate.unlink()
        self.assertNotIn("private-", self.cli().stderr)
