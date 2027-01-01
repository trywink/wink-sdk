"""Ensure PR evidence cannot satisfy the publication verifier."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import contribute
import runtime


class Profiles(unittest.TestCase):
    def setUp(self):
        self.full = dict(version=8, source="a"*64, native={"ios-phone": "apple-native"},
                         targets=sorted(runtime.REQUIRED_TARGETS),
                         cases=sorted(runtime.REQUIRED_CASES) + ["flow.extra"])

    def test_scope(self):
        subset = runtime.critical_plan(self.full)
        self.assertEqual(len(subset["cases"]), 8)
        self.assertEqual(subset["targets"], self.full["targets"])
        self.assertIn("flow.extra", self.full["cases"])
        with tempfile.TemporaryDirectory() as folder:
            plan = Path(folder).resolve() / "plan.json"
            plan.write_text(json.dumps(subset))
            with self.assertRaisesRegex(ValueError, "complete candidate matrix"):
                contribute.check(plan, self.full)

    def test_missing(self):
        for key in ("cases", "targets"):
            partial = dict(self.full)
            partial[key] = partial[key][:-2]
            with self.assertRaisesRegex(ValueError, "Incomplete protected"):
                runtime.critical_plan(partial)

    def test_workflows(self):
        root = Path(__file__).resolve().parents[2] / ".github/workflows"
        release = (root / "release.yml").read_text()
        tests = (root / "tests.yml").read_text()
        publish = (root.parents[1] / "scripts/release/publish.sh").read_text()
        self.assertNotIn("WINK_PARITY_OPTIONAL", tests + release + publish)
        self.assertIn("name: Runtime evidence\n    runs-on: ubuntu-24.04", tests)
        self.assertIn("name: SDK parity\n    if: always()", tests)
        self.assertIn("needs: [swift, web, vectors, contract, adapters, runtime]", tests)
        self.assertIn("runs-on: wink-parity-ephemeral", release)
        self.assertIn("timeout-minutes: 10", tests.split("\n  runtime:", 1)[1].split("\n  parity:", 1)[0])
        self.assertIn("scripts/parity/hosted.py", tests)
        self.assertNotIn("wink-parity-ephemeral", tests)
        self.assertNotIn("/opt/wink", tests)
        self.assertNotIn("--critical-pr", release)
        self.assertIn("needs: [version, verify, release-review, installer]", release)

    def test_release_floor(self):
        self.assertEqual(len(runtime.REQUIRED_CASES), 147)
        self.assertEqual(len(runtime.REQUIRED_TARGETS), 32)
        runtime.check_catalog(self.full)
        for key in ("cases", "targets"):
            partial = dict(self.full)
            partial[key] = ["replacement"] + partial[key][1:]
            with patch.object(runtime.subprocess, "check_output", return_value=json.dumps(partial)):
                with self.assertRaisesRegex(ValueError, "Incomplete protected"):
                    runtime.run("HEAD", Path("missing"))

    def test_verify_pr_rebuilds_expected_plan(self):
        with tempfile.TemporaryDirectory() as folder:
            plan = Path(folder).resolve() / "plan.json"
            subset = runtime.critical_plan(self.full)
            subset["cases"].pop()
            plan.write_text(json.dumps(subset))
            with patch.object(runtime.verifier, "plan", return_value=self.full):
                with self.assertRaisesRegex(ValueError, "complete candidate matrix"):
                    runtime.verify_pr(plan, "HEAD")
