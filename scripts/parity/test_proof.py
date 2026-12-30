"""Exercise the review boundary with synthetic observations."""

import copy
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest

import proof


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def delivery(name):
    record = {"target": name, "identity": f"{name} test device", "execution": "target-runtime",
              "source": digest("candidate"), "build": digest(f"{name} binary")}
    for scenario, expected in proof.DELIVERY.items():
        row = record[scenario] = copy.deepcopy(expected)
        for key in proof.DELIVERY_TRACES:
            row[key] = digest(f"{name} {scenario} {key}")
        if scenario != "mediaRetry":
            row.update(committedCursor=1001, restoredCursor=1001, cursor=1001, nextReply=1003,
                       duplicateRejections=int(scenario == "withoutAck"),
                       deliveries=[1003] if scenario == "withAck" else [1001, 1003])
    return record


def target(name, cases):
    result = {
        "delivery": delivery(name),
        "identity": f"{name} test device",
        "osVersion": "Test OS 1.0",
        "environment": "Emulator 2.0",
        "build": digest(f"{name} binary"),
        "observations": {
            case: {
                "result": "runtime-pass", "observed": f"{case} on {name}", "trace": digest(f"{name} {case}"),
                "visual": {"width": 320, "height": 640, "reference": digest(name + case), "capture": digest(name + case)},
                "equivalence": {"behavior": digest("events " + case), "appearance": digest("layout " + case)},
            }
            for case in cases
        },
    }
    for case in ("flow.visual-inbox-compact", "flow.visual-inbox-regular"):
        if case in result["observations"]:
            dimensions = proof.MEASUREMENTS[case]
            result["observations"][case]["visual"].update(width=dimensions["width"], height=dimensions["height"])
    if name == "ios-phone":
        result["native"] = {
            "surface": "apple-native", "externalUI": False, "webRuntime": False,
            "surfaceTrace": digest("ios surface"), "processTrace": digest("ios processes"),
            "buildInventory": digest("ios package"), "releaseInventory": digest("ios release"),
        }
    else:
        for case, item in result["observations"].items():
            item["iosReference"] = digest("ios-phone" + case)
    return result


class ProofTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.folder = self.root / "ui" / "parity" / "evidence"
        self.folder.mkdir(parents=True)
        self.review = self.folder / "review.json"
        self.plan = {"version": 8, "source": digest("candidate"), "cases": ["tap", "record"],
                     "targets": ["unity", "unreal", "ios-phone"], "native": {"ios-phone": "apple-native"}}
        self.document = {
            "version": 8, "source": self.plan["source"], "reviewer": "QA fixture",
            "targets": {name: target(name, self.plan["cases"]) for name in self.plan["targets"]},
        }

    def write(self, document=None, *, data=None):
        if data is None:
            data = json.dumps(document if document is not None else self.document).encode()
        self.review.write_bytes(data)

    def verify(self, plan=None):
        with proof.private_directory(self.folder) as directory:
            proof.read_review(directory, self.plan if plan is None else plan)

    def test_every_consumer_matches_both_ios_outcomes_for_every_case(self):
        for name in ("html-chrome", "new-player"):
            self.plan["targets"].append(name)
            self.document["targets"][name] = target(name, self.plan["cases"])
        self.write()
        self.verify()
        for name in ("ios-phone", "unity", "new-player", "html-chrome"):
            for dimension in ("behavior", "appearance"):
                with self.subTest(target=name, dimension=dimension):
                    changed = copy.deepcopy(self.document)
                    changed["targets"][name]["observations"]["tap"]["equivalence"][dimension] = digest("drift")
                    self.write(changed)
                    self.assertRaisesRegex(ValueError, "iOS " + dimension, self.verify)
        for key in ("visual", "equivalence"):
            changed = copy.deepcopy(self.document)
            del changed["targets"]["html-chrome"]["observations"]["record"][key]
            self.write(changed)
            self.assertRaises(ValueError, self.verify)

    def test_reference_is_mandatory_and_equivalence_cannot_reuse_another_artifact(self):
        self.write()
        for missing in ({"targets": ["unity", "unreal"], "native": {}}, {"native": {"ios-phone": "host-native"}}):
            self.assertRaisesRegex(ValueError, "ios-phone", self.verify, {**self.plan, **missing})
        for bad in (None, {}, "", "0" * 64, digest("layout tap"), digest("events record"), digest("unity tap"),
                    digest("unitytap"), digest("candidate"), digest("ios package")):
            with self.subTest(bad=bad):
                changed = copy.deepcopy(self.document)
                for row in changed["targets"].values():
                    row["observations"]["tap"]["equivalence"]["behavior"] = bad
                self.write(changed)
                self.assertRaises(ValueError, self.verify)

    def test_unanimous_inbox_clipping_fails_even_with_matching_screenshots(self):
        for case in ("flow.visual-inbox-compact", "flow.visual-inbox-regular"):
            self.plan["cases"] = [case]
            for name in self.plan["targets"]:
                row = self.document["targets"][name] = target(name, [case])
                row["observations"][case]["measurements"] = proof.MEASUREMENTS[case].copy()
            self.write()
            self.verify()
            visual = row["observations"][case]["visual"]
            with self.subTest(case=case):
                original = visual.copy()
                visual.update(width=2, height=1)
                self.write()
                self.assertRaisesRegex(ValueError, "1x capture", self.verify)
                visual.update(original)
            for row in self.document["targets"].values():
                row["observations"][case]["measurements"]["scroll"] = 1
            self.write()
            self.assertRaisesRegex(ValueError, "Unexpected scroll", self.verify)

    def test_shared_media_and_button_regressions_fail_even_when_all_targets_agree(self):
        for suffix, field in (("voice-signal", "lostWindows"), ("optional-narration", "nextAudioTracks"),
                              ("transfer-limits", "overBudget"), ("follow-up-buttons", "edgeSpikes")):
            case = "flow.visual-" + suffix
            self.plan["cases"] = [case]
            for name in self.plan["targets"]:
                row = self.document["targets"][name] = target(name, [case])
                row["observations"][case]["measurements"] = proof.MEASUREMENTS[case].copy()
            self.write()
            self.verify()
            for row in self.document["targets"].values():
                row["observations"][case]["measurements"][field] = 1
            self.write()
            self.assertRaisesRegex(ValueError, "Unexpected " + field, self.verify)

    def test_thumbnail_is_not_a_full_frame(self):
        for case in ("flow.visual-composer-fit", "flow.visual-follow-up-buttons", "control.send"):
            self.assertRaises(ValueError, proof.check_frame_size, case, 2, 1, case)
        self.assertRaises(ValueError, proof.check_frame_size, "flow.visual-composer-fit", 692, 346, "composer")

    def test_native_dimensions_must_match_the_high_density_fixture(self):
        for case, scale in ((proof.HIDPI, 2), (proof.TRIPLE, 3)):
            with self.subTest(case=case):
                self.check_density(case, scale)

    def check_density(self, case, scale):
        self.plan["cases"] = [case]
        for name in self.plan["targets"]:
            row = self.document["targets"][name] = target(name, [case])
            sample = row["observations"][case]
            sample["measurements"] = proof.MEASUREMENTS[case].copy()
            sample["visual"].update(width=320 * scale, height=568 * scale)
        self.write()
        self.verify()
        sample["visual"].update(width=320 * (scale - 1), height=568 * (scale - 1))
        self.write()
        self.assertRaisesRegex(ValueError, f"{scale}x capture", self.verify)

    def test_previous_reviews_cannot_certify_cross_platform_equivalence(self):
        for version in (6, 7):
            self.write({**self.document, "version": version})
            self.assertRaisesRegex(ValueError, "version 8", self.verify)

    def test_control_and_visual_flow_must_match_their_references(self):
        for case in ("control.mark", "flow.visual-panel"):
            plan = {**self.plan, "cases": [case]}
            for name in plan["targets"]:
                self.document["targets"][name] = target(name, [case])
            self.write()
            self.assertIsNone(self.verify(plan))
            observation = self.document["targets"]["unity"]["observations"][case]
            valid = observation.pop("visual")
            self.write()
            self.assertRaises(ValueError, self.verify, plan)
            for change in (
                {"capture": digest("changed")}, {"capture": "not a digest"}, {"width": True},
                {"height": 0}, {"height": 16385}, {"height": 16384, "width": 16384},
                {"reference": "", "capture": ""}, {"ignoredPixels": 1},
                {"reference": observation["trace"], "capture": observation["trace"]},
            ):
                with self.subTest(case=case, change=change):
                    observation["visual"] = {**valid, **change}
                    self.write()
                    self.assertRaises(ValueError, self.verify, plan)

    def test_web_views_need_the_same_case_on_ios(self):
        cases = ["control.mark", "flow.reply-markup", "flow.thread-drafts", "flow.visual-inbox", "flow.release-isolation"]
        self.plan.update(cases=cases, targets=["html-chrome", "ios-phone"], native={"ios-phone": "apple-native"})
        targets = self.document["targets"] = {name: target(name, cases) for name in self.plan["targets"]}
        web = targets["html-chrome"]["observations"]
        for name, row in targets.items():
            for case, item in row["observations"].items():
                item.pop("iosReference", None)
                if name == "ios-phone" or case.startswith(("control.", "flow.visual-")):
                    frame = digest(f"{name} frame {case}")
                    item["visual"] = dict(width=640, height=960, reference=frame, capture=frame)
        self.write()
        self.assertRaises(ValueError, self.verify)
        for case, item in web.items():
            frame = digest(f"html-chrome frame {case}")
            item["visual"] = dict(width=640, height=960, reference=frame, capture=frame)
            item["iosReference"] = digest(f"ios-phone frame {case}")
        self.write()
        self.verify()
        for case in cases:
            for key in ("visual", "iosReference", "trace"):
                value = web[case].pop(key)
                self.write()
                self.assertRaises(ValueError, self.verify)
                web[case][key] = value
        web["flow.reply-markup"]["iosReference"] = web["flow.thread-drafts"]["iosReference"]
        self.write()
        self.assertRaisesRegex(ValueError, "iOS reference", self.verify)

    def test_a_browser_capture_cannot_certify_a_native_target(self):
        self.plan["native"]["unity"] = "unity-engine"
        self.write()
        self.assertRaises(ValueError, self.verify)
        row = self.document["targets"]["unity"]
        del row["observations"]["tap"]["visual"]
        row["native"] = {
            "surface": "unity-engine", "externalUI": False, "webRuntime": False,
            "surfaceTrace": digest("surface"), "processTrace": digest("process"),
            "buildInventory": digest("package"), "releaseInventory": digest("release"),
        }
        self.write()
        self.assertRaises(ValueError, self.verify)  # Functional flows also need their visible outcome.
        for case, item in row["observations"].items():
            item["visual"] = {"width": 640, "height": 480, "reference": digest(case), "capture": digest(case)}
        self.write()
        self.assertIsNone(self.verify())
        for field in tuple(row["native"]):
            missing = copy.deepcopy(self.document)
            del missing["targets"]["unity"]["native"][field]
            self.write(missing)
            self.assertRaises(ValueError, self.verify)
        for key, value in (
            ("surface", "browser"), ("surface", "android-native"), ("externalUI", 0), ("externalUI", True),
            ("webRuntime", True), ("webRuntime", None), ("surfaceTrace", digest("unity tap")),
            ("processTrace", digest("surface")), ("buildInventory", digest("unity binary")),
            ("releaseInventory", digest("record")), ("releaseInventory", "pending"),
        ):
            with self.subTest(key=key, value=value):
                changed = copy.deepcopy(self.document)
                changed["targets"]["unity"]["native"][key] = value
                self.write(changed)
                self.assertRaises(ValueError, self.verify)
        self.write()
        for wrong in (True, {"missing": "unity-engine"}, {"unity": "browser"}):
            self.assertRaises(ValueError, self.verify, {**self.plan, "native": wrong})

    def test_gesture_counts_are_required_even_when_frames_match(self):
        outcomes = {
            "flow.visual-mark-anchor": dict(initialRight=1, initialHeightMatches=1, dragOpens=0, restoredAnchors=1, clippedMarks=0),
            "flow.visual-capture-return": dict(hostReads=0, recordingStarts=0, attachments=0, hostActions=0),
            "flow.visual-capture-scope": dict(tapFullPreviews=1, buttonFullPreviews=1, foreignSurfaces=0, sends=0),
            "flow.visual-reverse-crop": dict(receivedImages=1, correctCorners=4, inkOnTarget=1, borderLeaks=0, toolLeaks=0),
            "flow.visual-gesture-ownership": dict(leakedActions=0, stuckPointers=0, nextHostActions=1),
            "flow.visual-picker-interruption": dict(acquisitions=0, attachments=0, leakedActions=0, nextHostActions=1, overlays=1),
            "flow.visual-composer-fit": {
                "composers": 2, "instructionCounterInside": 1, "replyCounterInTools": 1, "overlaps": 0, "cardScrolls": 0, "clippedActions": 0,
            },
            "flow.visual-history-position": {
                "anchorChanges": 0, "offsetChanges": 0, "newReplyVisible": 1, "endsReached": 2, "hostScrolls": 0,
            },
            "flow.visual-answer-replay": {
                "deliveries": 1, "orderedAnswers": 1, "restoredChoices": 2, "wrongChoices": 0, "repeatDeliveries": 0,
            },
            "flow.visual-preview-colour": {"swatches": 4, "changedSwatches": 0, "staleImages": 0, "stuckShields": 0},
            "flow.visual-preview-lifetime": {
                "wrongFrames": 0, "advancingClips": 2, "firstFrames": 2, "playersAfterClose": 0, "oldChannelFrames": 0,
            },
        }
        self.plan["cases"] = list(outcomes)
        for name in self.plan["targets"]:
            row = self.document["targets"][name] = target(name, outcomes)
            for case, values in outcomes.items():
                sample = row["observations"][case]
                if case == "flow.visual-composer-fit":
                    sample["visual"].update(width=1384, height=688)
                else:
                    sample["visual"].update(width=720, height=1600)
                sample["measurements"] = values.copy()
        self.write()
        self.verify()
        for case, values in outcomes.items():
            observation = self.document["targets"]["unity"]["observations"][case]
            for field, value in values.items():
                for wrong in (value + 1, bool(value), float(value), None):
                    with self.subTest(case=case, field=field, wrong=wrong):
                        observation["measurements"] = {**values, field: wrong}
                        self.write()
                        self.assertRaisesRegex(ValueError, "Unexpected " + field, self.verify)
            for incomplete in ({}, {**values, "extra": 0}):
                observation["measurements"] = incomplete
                self.write()
                self.assertRaises(ValueError, self.verify)
            del observation["measurements"]
            self.write()
            self.assertRaises(ValueError, self.verify)
            observation["measurements"] = values.copy()
        # Platform agreement alone cannot establish that an unsafe gesture is correct.
        for row in self.document["targets"].values():
            row["observations"]["flow.visual-capture-return"]["measurements"]["hostReads"] = 1
        self.write()
        self.assertRaisesRegex(ValueError, "Unexpected hostReads", self.verify)

    def test_counters_cover_both_composers_without_normalizing_unicode(self):
        readings = {}
        for name, text, count in proof.counter_inputs():
            self.assertNotIn(name, readings)
            left = 280 - count
            remaining = 5000 - len(text.encode("utf-8"))
            unit = "characters"
            if 0 <= left and remaining < left:
                left, unit = remaining, "bytes"
            readings[name] = dict(
                left=left, unit=unit, unchanged=True, sendEnabled=bool(text) and left >= 0,
                number="" if left > 20 else f"{left}" + (" B" if unit == "bytes" else ""),
            )
        self.assertEqual(len(readings), 25)
        self.assertEqual(readings["hangul"], dict(left=0, unit="characters", number="0", unchanged=True, sendEnabled=True))
        self.assertEqual(readings["family-201"]["number"], "-25 B")
        self.assertEqual(readings["both-over"]["number"], "-1")
        self.assertEqual(readings["bytes-4979"]["number"], "")
        self.assertEqual(readings["bytes-4980"]["number"], "20 B")
        self.assertEqual(readings["bytes-5000"]["number"], "0 B")
        self.assertFalse(readings["empty"]["sendEnabled"])
        case = "control.characters-remaining"
        self.plan["cases"] = [case]
        for name in self.plan["targets"]:
            row = target(name, [case])
            self.document["targets"][name] = row
            item = row["observations"][case]
            item["visual"].update(width=720, height=800)
            item["composers"] = {"new": readings, "reply": readings}
        self.write()
        self.assertIsNone(self.verify())
        for comp in ("new", "reply"):
            for name, key, wrong in (
                ("hangul", "left", -2), ("hangul", "left", False), ("accent", "unchanged", 1),
                ("flag", "unchanged", False), ("ascii-259", "number", "21"), ("ascii-260", "number", ""),
                ("bytes-5000", "unit", "characters"), ("bytes-5001", "sendEnabled", True),
                ("empty", "sendEnabled", True), ("ascii-280", "sendEnabled", False),
                ("family-201", "number", "-25"), ("both-over", "number", "-2025 B"),
            ):
                with self.subTest(composer=comp, row=name, field=key):
                    changed = copy.deepcopy(self.document)
                    item = changed["targets"]["unity"]["observations"][case]
                    item["composers"][comp] = copy.deepcopy(readings)
                    item["composers"][comp][name][key] = wrong
                    self.write(changed)
                    self.assertRaisesRegex(ValueError, f"Unexpected {key} .*{comp} / {name}", self.verify)
        for incomplete in ({}, {"new": readings}, {"new": readings, "reply": {}},
                           {"new": {**readings, "other": readings["empty"]}, "reply": readings}):
            changed = copy.deepcopy(self.document)
            changed["targets"]["unity"]["observations"][case]["composers"] = incomplete
            self.write(changed)
            self.assertRaises(ValueError, self.verify)

    def test_older_review_cannot_certify_measured_counters(self):
        self.write({**self.document, "version": 4})
        self.assertRaisesRegex(ValueError, "version 8", self.verify)

    def test_delivery_is_required_for_each_exact_runtime_and_build(self):
        self.write()
        self.verify()
        for key, value in (
            ("target", "unreal"), ("build", digest("other build")), ("source", digest("other source")),
            ("identity", "desktop proxy"), ("execution", "desktop-adapter"), ("withoutAck", None),
            ("withAck", None), ("mediaRetry", None), ("unplanned", {}),
        ):
            with self.subTest(key=key):
                changed = copy.deepcopy(self.document)
                record = changed["targets"]["unity"]["delivery"]
                if value is None:
                    del record[key]
                else:
                    record[key] = value
                self.write(changed)
                self.assertRaises(ValueError, self.verify)
        del self.document["targets"]["unity"]["delivery"]
        self.write()
        self.assertRaises(ValueError, self.verify)

    def test_delivery_traces_cannot_be_relabelled_or_shared(self):
        targets = self.document["targets"]
        record = targets["unity"]["delivery"]
        for trace in (
            targets["unreal"]["delivery"]["mediaRetry"]["targetTrace"],
            record["withAck"]["receiverTrace"], record["withoutAck"]["relayTrace"],
            targets["unreal"]["observations"]["tap"]["trace"], targets["unity"]["build"],
            self.plan["source"], digest(""), "missing",
        ):
            changed = copy.deepcopy(self.document)
            changed["targets"]["unity"]["delivery"]["withoutAck"]["targetTrace"] = trace
            self.write(changed)
            self.assertRaises(ValueError, self.verify)
        targets["unreal"]["delivery"]["withAck"] = copy.deepcopy(record["withAck"])
        self.write()
        self.assertRaises(ValueError, self.verify)

    def test_no_ack_can_also_resume_without_a_duplicate(self):
        row = self.document["targets"]["unity"]["delivery"]["withoutAck"]
        row.update(deliveries=[1003], duplicateRejections=0)
        self.write()
        self.verify()
        row["duplicateRejections"] = False
        self.write()
        self.assertRaises(ValueError, self.verify)

    def test_restart_must_resume_the_locally_committed_cursor(self):
        for scenario, key, wrong in (
            ("withoutAck", "duplicateEffects", 1), ("withAck", "duplicateCharges", 1),
            ("mediaRetry", "duplicateEffects", 1), ("withoutAck", "deliveries", [1003, 1003]),
            ("withoutAck", "cursor", 0), ("withoutAck", "cursor", True),
            ("withAck", "nextReply", 1001), ("withAck", "nextReply", 2**53),
            ("withAck", "restoredCursor", 1002), ("withAck", "committedCursor", 1000),
            ("withoutAck", "cursorSource", "supervisor"),
            ("withAck", "events", ["relay-ack", "local-commit", "restore", "hello"]),
            ("withoutAck", "deliveries", [1003]), ("withAck", "deliveries", [1001, 1003]),
            ("withoutAck", "deliveries", [1001.0, 1003]), ("withoutAck", "duplicateRejections", 0),
            ("withAck", "relayAck", 1), ("withoutAck", "deviceRestored", False),
            ("withAck", "hostRestored", False), ("withAck", "queueRemaining", 1),
            ("withoutAck", "caughtUpDeliveries", 1), ("withAck", "messages", 3),
            ("withoutAck", "closedSockets", [4403, 1000]), ("withAck", "reconnectStatus", 101),
            ("mediaRetry", "postStatuses", [201, 201, 200]), ("mediaRetry", "media", True),
            ("mediaRetry", "media", 2), ("mediaRetry", "messages", 1),
            ("mediaRetry", "sameEnvelope", False), ("mediaRetry", "mp4OpenedIdentical", False),
            ("mediaRetry", "restoredDownloadsMatched", 2), ("mediaRetry", "confirmedUploads", 2),
        ):
            with self.subTest(scenario=scenario, key=key):
                changed = copy.deepcopy(self.document)
                changed["targets"]["unity"]["delivery"][scenario][key] = wrong
                self.write(changed)
                self.assertRaises(ValueError, self.verify)

    def test_previous_review_cannot_skip_delivery(self):
        self.write({**self.document, "version": 5})
        self.assertRaisesRegex(ValueError, "version 8", self.verify)
        self.write()
        self.assertRaises(ValueError, self.verify, {**self.plan, "version": 5})

    def test_review_with_all_pairs(self):
        self.write()
        self.verify()

    def test_one_binary_on_several_devices_still_needs_separate_traces(self):
        targets = self.document["targets"]
        targets["unreal"]["build"] = targets["unity"]["build"]
        targets["unreal"]["delivery"]["build"] = targets["unity"]["build"]
        self.write()
        self.assertIsNone(self.verify())
        targets["unreal"]["observations"] = targets["unity"]["observations"]
        self.write()
        self.assertRaises(ValueError, self.verify)

    def test_wrong_candidate_or_incomplete_plan(self):
        self.write()
        for updates in (
            {"source": digest("another candidate")}, {"version": True}, {"source": "not a digest"},
            {"cases": ["tap", "record", "tap"]}, {"targets": ["unity"]}, {"targets": []}, {"cases": []},
            {"cases": ["tap", "record", "paint"]}, {"targets": ["unity", "unreal", "web"]}, {"targets": [{}]},
        ):
            with self.subTest(updates=updates):
                self.assertRaises(ValueError, self.verify, {**self.plan, **updates})

    def test_ambiguous_or_malformed_json(self):
        original = json.dumps(self.document).encode()
        for data in (
            original.replace(b'"reviewer":', b'"reviewer": "first", "reviewer":'),
            original.replace(b'"tap":', br'"t\u0061p": {}, "tap":', 1),
            original.replace(b'"version": 8', b'"version": true'),
            original.replace(b'"version": 8', b'"version": 8.0'),
            original.replace(b'"QA fixture"', br'"\ud800"'),
            original.replace(b'"QA fixture"', b'NaN'),
            original + original, b"\xff", b"[]", b"[" * 2000, b"{}",
        ):
            self.write(data=data)
            self.assertRaises(ValueError, self.verify)

    def test_insufficient_runtime_evidence(self):
        row = ("targets", "unity")
        observations = (*row, "observations")
        case = (*observations, "tap")
        for path, value in (
            (("reviewer",), "  "), (("source",), digest("previous")), (("extra",), True),
            (("targets", "android"), {}), (("targets", "unreal"), None), ((*row, "identity"), ""),
            ((*row, "environment"), None), ((*row, "osVersion"), "OS"), ((*row, "build"), "debug"),
            ((*row, "build"), self.plan["source"]),
            ((*observations, "record"), None), ((*observations, "unknown"), {}), ((*case, "observed"), " "),
            ((*case, "result"), "skipped"), ((*case, "result"), "static-pass"), ((*case, "result"), False),
            ((*case, "trace"), digest("unreal record")), ((*case, "trace"), digest("unity record")),
            ((*case, "trace"), digest("")), ((*case, "trace"), "0" * 64), ((*case, "trace"), "A" * 64),
            ((*case, "trace"), self.plan["source"]), ((*case, "trace"), digest("unreal binary")),
            ((*case, "trace"), None), ((*case, "exception"), "skip"),
        ):
            with self.subTest(path=path, value=value):
                changed = copy.deepcopy(self.document)
                current = changed
                for field in path[:-1]:
                    current = current[field]
                if value is None:
                    del current[path[-1]]
                else:
                    current[path[-1]] = value
                self.write(changed)
                self.assertRaises(ValueError, self.verify)

    def test_artifact_stream_and_file_boundaries(self):
        data = b"fixture" * 300000
        expected = hashlib.sha256(data).hexdigest()
        path = self.folder / (expected + ".artifact")
        path.write_bytes(data)
        with proof.private_directory(self.folder) as directory:
            proof._check_artifact(directory, expected)
            link = self.root / "other"
            os.link(path, link)
            self.assertRaises(ValueError, proof._check_artifact, directory, expected)
            path.unlink()
            path.symlink_to(link)
            self.assertRaises(OSError, proof._check_artifact, directory, expected)
            path.unlink()
            os.mkfifo(path)
            self.assertRaises(ValueError, proof._check_artifact, directory, expected)

    def test_missing_and_special_files(self):
        self.assertRaises(FileNotFoundError, self.verify)
        os.mkfifo(self.review)
        self.assertRaises(ValueError, self.verify)
        self.review.unlink()
        self.review.mkdir()
        self.assertRaises(ValueError, self.verify)

    def test_reject_oversized_or_hard_linked_review(self):
        self.write()
        link = self.root / "other"
        os.link(self.review, link)
        self.assertRaises(ValueError, self.verify)
        link.unlink()
        with self.review.open("ab") as handle:
            handle.truncate(8 * 1024 * 1024 + 1)
        self.assertRaises(ValueError, self.verify)

    def test_symlinks_in_evidence_path(self):
        self.write()
        for path in (self.review, self.folder, self.folder.parent, self.folder.parent.parent):
            with self.subTest(path=path.name):
                real = path.rename(self.root / "elsewhere")
                path.symlink_to(real)
                try:
                    self.assertRaises(OSError, self.verify)
                finally:
                    path.unlink()
                    real.rename(path)
