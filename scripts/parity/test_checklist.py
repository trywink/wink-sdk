import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from checklist import checklist


class ChecklistTests(unittest.TestCase):
    def setUp(self):
        cases = ["control.send", "flow.sealed-round-trip", "flow.new-view"]
        self.plan = {"cases": cases, "native": {"ios-phone": "apple-native"}, "targets": ["ios-phone", "html-chrome"]}
        self.steps = {case: {"action": "Open it.", "expect": "The host receives it."} for case in cases}

    def test_lists_every_step_and_defaults_new_flows_to_visual_review(self):
        items = list(checklist(self.plan, "html-chrome", self.steps))
        self.assertEqual(len(items), 3)
        for case, item in zip(self.plan["cases"], items):
            self.assertIn("[ ] " + case, item)
            self.assertIn("runtime trace", item)
            self.assertIn("The host receives it.", item)
        for item in items:
            self.assertIn("approved target pixels", item)
            self.assertIn("approved ios-phone reference", item)
            self.assertIn("iOS behavior and appearance", item)

    def test_reference_target_does_not_compare_against_itself(self):
        for item in checklist(self.plan, "ios-phone", self.steps):
            self.assertIn("approved target pixels", item)
            self.assertNotIn("ios-phone reference", item)

    def test_unknown_target_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "absent target"):
            list(checklist(self.plan, "missing", self.steps))
