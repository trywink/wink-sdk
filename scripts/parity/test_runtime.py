"""Exercise the job boundary with two disposable collectors and a tiny test plan."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import contribute
import pixels
import proof
import runtime
import test_contribute
from test_proof import digest, target


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name).resolve()
        catalog = patch.object(runtime, "check_catalog", side_effect=proof._check_plan)
        catalog.start()
        self.addCleanup(catalog.stop)
        self.plan = dict(version=8, source=digest("candidate"), cases=["flow.offline"],
                         targets=["ios-phone", "html-chrome"], native={"ios-phone": "apple-native"})
        self.drivers = self.directory / "drivers"
        self.drivers.mkdir()
        (self.drivers / "references").mkdir()
        self.addCleanup(patch.stopall)
        patch.object(subprocess, "check_output", return_value=json.dumps(self.plan)).start()

    def test_missing_collectors_fail_before_launch(self):
        with self.assertRaisesRegex(ValueError, "ios-phone, html-chrome"):
            runtime.run("HEAD", self.drivers)

    def test_recompute_from_private_run_and_refuse_substitution(self):
        test_contribute.ContributionTests.record(self, self.plan)
        frame = bytes([12, 4, 9, 255, 201, 111, 61, 255]) * (320 * 568 // 2)
        reference = pixels.compare_frames(lambda *_: frame, "ref", "actual", 320, 568)["reference"]

        def store(value):
            (self.directory / (digest(value) + ".artifact")).write_text(value)

        for value in ("ios surface", "ios processes", "ios package", "ios release"):
            store(value)
        for name in self.plan["targets"]:
            driver = self.drivers / name
            driver.write_text('#!/bin/sh\nset -eu\ntest -s inputs.json\ncp "$(dirname "$0")"/../"$3"*.* .\n'
                              'cp "$(dirname "$0")"/../*.artifact .\n')
            driver.chmod(0o700)
            result = target(name, self.plan["cases"])
            if name != "ios-phone":
                result["observations"]["flow.offline"]["iosReference"] = reference
            (self.directory / (name + ".result.json")).write_text(json.dumps(result))
            store(name + " binary")
            for scenario in proof.DELIVERY:
                for key in proof.DELIVERY_TRACES:
                    store(f"{name} {scenario} {key}")
            stem = name + "__flow.offline"
            metadata = dict(source=self.plan["source"], target=name, case="flow.offline", width=320, height=568)
            (self.directory / (stem + ".frame.json")).write_text(json.dumps(metadata))
            (self.directory / (stem + ".rgba")).write_bytes(frame)
            (self.directory / (stem + ".trace")).write_text("events " + name)
            (self.drivers / "references" / (stem + ".reference.rgba")).write_bytes(frame)

        invoke = subprocess.run
        checked = []

        def intercept(cmd, **kwargs):
            if "--plan" not in cmd:
                return invoke(cmd, **kwargs)
            checked.append(cmd[-1])
            contribute.check(cmd[-1], self.plan)

        with patch.object(subprocess, "run", side_effect=intercept):
            runtime.run("HEAD", self.drivers)
            self.assertEqual(len(checked), 1)
            self.assertFalse(checked[0].exists())
            (self.directory / (stem + ".reference.rgba")).write_bytes(frame)
            with self.assertRaises(FileExistsError):
                runtime.run("HEAD", self.drivers)

    def test_pr_concurrency_and_failure(self):
        import threading
        for name in self.plan["targets"]:
            driver = self.drivers / name
            driver.touch()
            driver.chmod(0o700)
        slots = self.drivers / "pr-parallelism"
        barrier = threading.Barrier(2, timeout=5)

        def collect(cmd, **kwargs):
            barrier.wait()
            raise subprocess.CalledProcessError(1, cmd)

        with patch.object(runtime, "critical_plan", return_value=self.plan), patch.object(subprocess, "run", side_effect=collect) as run:
            slots.write_text("33")
            with self.assertRaisesRegex(ValueError, "Invalid runner capacity"):
                runtime.run("HEAD", self.drivers, critical=True)
            run.assert_not_called()
            slots.write_text("2")
            with self.assertRaises(subprocess.CalledProcessError):
                runtime.run("HEAD", self.drivers, critical=True)
            self.assertEqual(run.call_count, 2)
