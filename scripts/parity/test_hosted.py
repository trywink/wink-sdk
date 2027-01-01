"""Portable regressions must run, including new cases picked up by discovery."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import hosted


class HostedTests(unittest.TestCase):
    def test_summary_rejects_missing_partial_or_skipped_runs(self):
        full = "# pass 5\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n"
        self.assertEqual(hosted.summary(full), 5)
        for key in ("fail", "cancelled", "skipped", "todo"):
            with self.assertRaises(ValueError):
                hosted.summary(full.replace(key + " 0", key + " 1"))
        for partial in ("", "# pass 1", full.replace("pass 5", "pass 0")):
            with self.assertRaises(ValueError):
                hosted.summary(partial)

    def test_new_regression_is_required_without_workflow_edit(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(hosted, "CRITICAL", Path(tmp)):
            with self.assertRaises(ValueError):
                hosted.suites()
            new = Path(tmp) / "media" / "retry.test.mjs"
            new.parent.mkdir()
            new.touch()
            self.assertIn(new, hosted.suites())

    def test_required_regression_files_exist(self):
        for path in hosted.suites():
            self.assertTrue(path.is_file(), path)
        self.assertIn(hosted.CRITICAL / "unreadable-attachment.test.mjs", hosted.suites())
