"""The rotation rule changes once without making published cases editable."""
import json
from pathlib import Path
import unittest

import gate


class RotationContract(unittest.TestCase):
    def test_exact_migration(self):
        old = {
            "id": "flow.viewport-change",
            "action": "Draw on a target. Resize or rotate the view, change scale, crop the target and send the capture to the test host.",
            "expect": "The stroke stays on the target both on screen and in the received pixels. The mark and tools are absent from the capture."
        }
        path = Path(__file__).resolve().parents[2] / gate.FLOWS
        new = next(row for row in json.loads(path.read_text()) if row["id"] == old["id"])
        self.assertNotEqual(old, new)
        matches = gate.published_case_matches
        self.assertTrue(matches(gate.FLOWS, old, new))
        self.assertTrue(matches(gate.FLOWS, new, new))
        self.assertFalse(matches(gate.FLOWS, new, old))
        self.assertFalse(matches(gate.CONTROLS, old, new))
        self.assertFalse(matches(gate.FLOWS, old, None))
        for field in old:
            self.assertFalse(matches(gate.FLOWS, dict(old, **{field: "different"}), new))
            self.assertFalse(matches(gate.FLOWS, old, dict(new, **{field: "different"})))
