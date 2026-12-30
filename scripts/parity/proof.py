"""Verify the runtime evidence of the exact candidate and its runtime matrix."""

from contextlib import ExitStack, contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys


_REVIEW = "review.json"
NATIVE_TRACES = ("surfaceTrace", "processTrace", "buildInventory", "releaseInventory")
_EMPTY_DIGEST = hashlib.sha256(b"").hexdigest()


def _read_file(directory, name, limit):
    descriptor = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    try:
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not 0 < info.st_size <= limit:
            raise ValueError(f"{name} must be a non-empty regular file without links, at most {limit} bytes")
        with os.fdopen(descriptor, "rb", closefd=False) as handle:
            data = handle.read(limit + 1)
        if len(data) != info.st_size:
            raise ValueError(f"{name} changed while reading")
        return data
    finally:
        os.close(descriptor)


@contextmanager
def private_directory(folder):
    # Pin every component, including the parent directories. The CI workspace
    # and reviewed checkout must never supply the private files.
    path = Path(folder).absolute()
    # macOS exposes temporary storage under these system-owned aliases.
    if sys.platform == "darwin" and path.parts[1:2] in (("var",), ("tmp",)):
        path = Path("/private", *path.parts[1:])
    if any(os.path.lexists(parent / ".git") for parent in (path, *path.parents)):
        raise ValueError("Keep the review folder outside the checkout")
    with ExitStack() as stack:
        directory = None
        for part in path.parts:
            if part == "..":
                raise ValueError("Use an absolute review directory without parent traversal")
            directory = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            stack.callback(os.close, directory)
        yield directory


def _check_artifact(directory, digest):
    # The digest was validated by _check_review. Large packages never need to
    # fit in RAM. Reject replacement, links and changes during the read.
    name = digest + ".artifact"
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(name, flags, dir_fd=directory), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size <= 0:
            raise ValueError("Expected a non-empty regular runtime artifact without links")
        remaining = info.st_size
        actual = hashlib.sha256()
        while remaining:
            block = stream.read(min(remaining, 1024 * 1024))
            if not block:
                raise ValueError("Short runtime artifact")
            actual.update(block)
            remaining -= len(block)
        after = os.stat(name, dir_fd=directory, follow_symlinks=False)
        if (not os.path.samestat(info, after) or info.st_size != after.st_size
                or info.st_ctime_ns != after.st_ctime_ns or actual.hexdigest() != digest):
            raise ValueError("Runtime artifact changed or digest mismatch")


def check_artifacts(directory, review):
    digests = set()
    for target in review["targets"].values():
        digests.add(target["build"])
        if "native" in target:
            digests.update(target["native"][key] for key in NATIVE_TRACES)
        for scenario in DELIVERY:
            digests.update(target["delivery"][scenario][key] for key in DELIVERY_TRACES)
    for digest in sorted(digests):
        _check_artifact(directory, digest)


def _unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON field in QA review")
    return result


def _invalid_constant(_):
    raise ValueError("Non-finite JSON number in QA review")


def _fields(value, expected, location):
    if not isinstance(value, dict) or value.keys() != set(expected):
        raise ValueError(f"Missing or unexpected fields in {location}")


def _text(value, label):
    if not isinstance(value, str) or not value.isprintable() or not value.strip():
        raise ValueError(f"Expected non-empty printable text for {label}")


def _digest(value, label):
    if not isinstance(value, str) or not re.fullmatch("[a-f0-9]{64}", value) or value in ("0" * 64, _EMPTY_DIGEST):
        raise ValueError(f"Expected the lowercase SHA-256 of a non-empty artifact for {label}")


def _check_version(document):
    if type(document["version"]) is not int or document["version"] != 8:
        raise ValueError("Expected version 8 for the parity plan and review")


def _check_plan(plan):
    _fields(plan, ("version", "source", "cases", "targets", "native"), "parity plan")
    _check_version(plan)
    _digest(plan["source"], "candidate")
    for name in ("cases", "targets"):
        identifiers = plan[name]
        if not isinstance(identifiers, list) or not identifiers:
            raise ValueError(f"Expected a non-empty list of {name}")
        for identifier in identifiers:
            _text(identifier, name)
        if len(set(identifiers)) != len(identifiers):
            raise ValueError(f"Duplicate {name} in parity plan")

    native = plan["native"]
    if not isinstance(native, dict) or not native.keys() <= set(plan["targets"]):
        raise ValueError("Invalid native targets in the parity plan")
    if native.get("ios-phone") != "apple-native":
        raise ValueError("The reference must be the native ios-phone target")
    allowed = ("apple-native", "android-native", "unity-engine", "unreal-slate", "host-native")
    if any(surface not in allowed for surface in native.values()):
        raise ValueError("Invalid native surface in the parity plan")


def _native(record, surface, name, reserved):
    # The reviewer inspects the actual host, package inventory, process tree and networking.
    # These hashes bind those independent artifacts without publishing the underlying captures.
    evidence = NATIVE_TRACES
    _fields(record, ("surface", "externalUI", "webRuntime", *evidence), name + " native review")
    if record["surface"] != surface or record["externalUI"] is not False or record["webRuntime"] is not False:
        raise ValueError(f"Wink must render inside the native host for {name}")
    for key in evidence:
        item = record[key]
        _digest(item, f"{name} {key}")
        if item in reserved:
            raise ValueError(f"Reused native evidence for {name} {key}")
        reserved.add(item)


def check_viewport(width, height, logical_width, logical_height, label):
    if any(type(n) is not int or not 64 <= n <= 16384 for n in (width, height, logical_width, logical_height)):
        raise ValueError(f"Invalid full viewport for {label}")
    # Allow fractional device densities and nearest-pixel rounding at either edge.
    if (width < logical_width or height < logical_height or
            2 * abs(width * logical_height - height * logical_width) > logical_width + logical_height):
        raise ValueError(f"Capture does not fit the logical viewport for {label}")


def check_frame_size(case, width, height, label):
    if case in (HIDPI, TRIPLE):
        expected = MEASUREMENTS[case]
        scale = expected["scale"]
        size = expected["nativeWidth"], expected["nativeHeight"]
    elif case in ("flow.visual-inbox-compact", "flow.visual-inbox-regular"):
        expected = MEASUREMENTS[case]
        scale = 1
        size = expected["width"], expected["height"]
    elif case == "flow.visual-composer-fit":
        return check_viewport(width, height, 692, 344, label)
    else:
        return check_viewport(width, height, width, height, label)
    if (width, height) != size:
        raise ValueError(f"Expected a native {scale}x capture for {label}")


def _visual(record, label):
    _fields(record, ("width", "height", "reference", "capture"), label)
    for dimension in ("width", "height"):
        value = record[dimension]
        if type(value) is not int or not 1 <= value <= 16384:
            raise ValueError(f"Invalid visual dimensions for {label}")
    if record["width"] * record["height"] > 33554432:
        raise ValueError(f"Visual capture too large for {label}")
    for key in ("reference", "capture"):
        _digest(record[key], f"{label} {key}")
    if record["reference"] != record["capture"]:
        raise ValueError(f"Visual regression for {label}")


# Signed counts come from the independent host and receiver traces. Reject a
# shared regression even when every integration produces the same bad outcome.
INBOX = {
    "rowsVisible": 2, "questionFirst": 1, "all": 2, "toSend": 0, "inProgress": 1, "scroll": 0, "clipped": 0,
    "conversationOpens": 2, "hostResumes": 1, "sends": 0,
}
HIDPI = "flow.visual-inbox-hidpi"
TRIPLE = "flow.visual-inbox-3x"
MEASUREMENTS = {
    "flow.visual-voice-signal": {
        "windows": 40, "quietWindows": 15, "peakWindow": 13, "lostWindows": 0,
        "staleBars": 0, "gap": 12, "regularPeak": 56, "compactPeak": 44,
    },
    "flow.visual-optional-narration": {
        "firstAudioTracks": 0, "optedInTracks": 1, "audibleMarkers": 1, "separateNotes": 1, "nextAudioTracks": 0,
    },
    "flow.visual-transfer-limits": {
        "maxVideoRuns": 1, "maxVoiceRuns": 2, "overBudget": 0, "mediaDebits": 2,
        "corruptFiles": 0, "changedSwatches": 0, "largerPacketsSelected": 0,
    },
    "flow.visual-follow-up-buttons": {
        "densities": 3, "edgeSpikes": 0, "disabledTintMismatches": 0, "restoredChoices": 2, "duplicateReplies": 0,
    },
    TRIPLE: {"nativeWidth": 960, "nativeHeight": 1704, "scale": 3, "textRegions": 1, "iconRegions": 1, "upscaled": 0},
    HIDPI: {"nativeWidth": 640, "nativeHeight": 1136, "scale": 2, "textRegions": 1, "iconRegions": 1, "upscaled": 0},
    "flow.visual-inbox-compact": {**INBOX, "width": 320, "height": 568},
    "flow.visual-inbox-regular": {**INBOX, "width": 390, "height": 844},
    "flow.visual-mark-anchor": {"initialRight": 1, "initialHeightMatches": 1, "dragOpens": 0, "restoredAnchors": 1, "clippedMarks": 0},
    "flow.visual-capture-return": {"hostReads": 0, "recordingStarts": 0, "attachments": 0, "hostActions": 0},
    "flow.visual-capture-scope": {"tapFullPreviews": 1, "buttonFullPreviews": 1, "foreignSurfaces": 0, "sends": 0},
    "flow.visual-reverse-crop": {"receivedImages": 1, "correctCorners": 4, "inkOnTarget": 1, "borderLeaks": 0, "toolLeaks": 0},
    "flow.visual-gesture-ownership": {"leakedActions": 0, "stuckPointers": 0, "nextHostActions": 1},
    "flow.visual-picker-interruption": {"acquisitions": 0, "attachments": 0, "leakedActions": 0, "nextHostActions": 1, "overlays": 1},
    "flow.visual-composer-fit": {
        "composers": 2, "instructionCounterInside": 1, "replyCounterInTools": 1, "overlaps": 0, "cardScrolls": 0, "clippedActions": 0,
    },
    "flow.visual-history-position": {"anchorChanges": 0, "offsetChanges": 0, "newReplyVisible": 1, "endsReached": 2, "hostScrolls": 0},
    "flow.visual-answer-replay": {"deliveries": 1, "orderedAnswers": 1, "restoredChoices": 2, "wrongChoices": 0, "repeatDeliveries": 0},
    "flow.visual-preview-colour": {"swatches": 4, "changedSwatches": 0, "staleImages": 0, "stuckShields": 0},
    "flow.visual-preview-lifetime": {
        "wrongFrames": 0, "advancingClips": 2, "firstFrames": 2, "playersAfterClose": 0, "oldChannelFrames": 0,
    },
}


def _measurements(counts, case, label):
    expected = MEASUREMENTS[case]
    _fields(counts, expected, label + " measurements")
    for field, value in expected.items():
        if type(counts[field]) is not int or counts[field] != value:
            raise ValueError(f"Unexpected {field} for {label}")


# Count the input elements explicitly. A shared bug in runtime text segmentation
# must not become the reference just because every target agrees.
COUNTER = "control.characters-remaining"
COMPOSERS = ("new", "reply")


def counter_inputs():
    """Yield the fixture name, the original text and its expected grapheme count."""
    yield "empty", "", 0
    for length in (1, 259, 260, 261, 279, 280, 281):
        yield f"ascii-{length}", "a" * length, length
    family = "👩‍👩‍👧‍👦"
    for name, element in (
        ("accent", "e\u0301"), ("flag", "🇪🇸"), ("family", family), ("coder", "👩🏿‍💻"),
        ("heart", "❤️"), ("keycap", "1️⃣"), ("hangul", "\u1112\u1161\u11ab"), ("zwj", "🏳️‍🌈"),
    ):
        yield name, "a" * 279 + element, 280
    for count in (199, 200, 201):
        yield f"family-{count}", family * count, count
    for size in (4979, 4980, 4999, 5000, 5001):
        prefix = "a" if size % 2 else "aa"
        yield f"bytes-{size}", prefix + "\u0301" * ((size - len(prefix)) // 2), len(prefix)
    yield "both-over", family * 281, 281


def _counter_readings(record, label):
    _fields(record, COMPOSERS, label + " composers")
    inputs = list(counter_inputs())
    for composer in COMPOSERS:
        rows = record[composer]
        _fields(rows, (name for name, _, _ in inputs), f"{label} / {composer}")
        for name, text, count in inputs:
            characters = 280 - count
            octets = 5000 - len(text.encode("utf-8"))
            show_bytes = characters >= 0 and octets < characters
            left = octets if show_bytes else characters
            expected = {
                "left": left,
                "unit": "bytes" if show_bytes else "characters",
                "number": "" if left > 20 else str(left) + (" B" if show_bytes else ""),
                "unchanged": True,
                "sendEnabled": bool(text) and left >= 0,
            }
            row = rows[name]
            location = f"{label} / {composer} / {name}"
            _fields(row, expected, location)
            for field, value in expected.items():
                if type(row[field]) is not type(value) or row[field] != value:
                    raise ValueError(f"Unexpected {field} for {location}")


# Per-target QA, independent of the list of UI cases supplied by the candidate.
DELIVERY_TRACES = ("targetTrace", "receiverTrace", "relayTrace")
RESTART = {
    "cursorSource": "restored-client", "duplicateEffects": 0, "duplicateCharges": 0,
    "deviceRestored": True, "hostRestored": True, "relayRestarted": True,
    "pendingRestored": True, "inboxRestored": True, "freshSession": True,
    "taskReplayRejected": True, "cachedReplyIdentical": True,
    "secondReplyAccepted": True, "caughtUpDeliveries": 0, "queueRemaining": 0,
    "closedSockets": [4403, 4403], "reconnectStatus": 403,
    "messages": 2, "media": 0,
}
DELIVERY = {
    "withoutAck": {**RESTART, "relayAck": False,
                   "events": ["local-commit", "restart", "restore", "hello"]},
    "withAck": {**RESTART, "relayAck": True,
                "events": ["local-commit", "relay-ack", "restart", "restore", "hello"]},
    "mediaRetry": {
        "duplicateEffects": 0, "duplicateCharges": 0,
        "senderRestored": True, "hostRestored": True, "relayRestarts": 2,
        "sameEnvelope": True, "postStatuses": [201, 200, 200],
        "confirmedUploads": 3, "sealedDownloadsMatched": 3, "restoredDownloadsMatched": 3,
        "pngOpenedIdentical": True, "m4aOpenedIdentical": True, "mp4OpenedIdentical": True,
        "taskReplayRejected": True, "cachedReplyIdentical": True,
        "messages": 0, "media": 1,
    },
}


def _exact(value, expected, label):
    # JSON true and 1 compare equal in Python, including inside arrays.
    if type(value) is not type(expected) or value != expected:
        raise ValueError(f"Unexpected delivery measurement for {label}")
    if isinstance(expected, list):
        for item, reference in zip(value, expected):
            _exact(item, reference, label)


def _delivery(target, name, source, reserved):
    record = target["delivery"]
    binding = {"target": name, "source": source, "build": target["build"],
               "identity": target["identity"], "execution": "target-runtime"}
    _fields(record, (*binding, *DELIVERY), name + " delivery")
    for field, value in binding.items():
        _exact(record[field], value, f"{name} delivery {field}")
    for scenario, expected in DELIVERY.items():
        row = record[scenario]
        label = f"{name} delivery {scenario}"
        fields = {*DELIVERY_TRACES, *expected}
        if scenario != "mediaRetry":
            fields.update(("committedCursor", "restoredCursor", "cursor", "nextReply",
                           "deliveries", "duplicateRejections"))
        _fields(row, fields, label)
        for key in DELIVERY_TRACES:
            artifact = row[key]
            _digest(artifact, f"{label} {key}")
            if artifact in reserved:
                raise ValueError(f"Reused delivery artifact for {label} {key}")
            reserved.add(artifact)
        for field, value in expected.items():
            _exact(row[field], value, f"{label} {field}")
        if scenario != "mediaRetry":
            first, second = row["cursor"], row["nextReply"]
            if type(first) is not int or type(second) is not int or not 0 < first < second < 2**53:
                raise ValueError(f"Invalid delivery cursors for {label}")
            for key in ("committedCursor", "restoredCursor"):
                _exact(row[key], first, f"{label} {key}")
            # A relay may retain its delivery mark even without a durable ACK.
            repeated = not expected["relayAck"] and row["deliveries"] == [first, second]
            _exact(row["deliveries"], [first, second] if repeated else [second], label + " deliveries")
            _exact(row["duplicateRejections"], int(repeated), label + " duplicateRejections")


def _compare_with_ios(targets, cases, reserved):
    # Each pair comes from a case-specific comparison. Raw device traces and native pixels stay independent.
    reference = targets["ios-phone"]["observations"]
    used = set(reserved)
    for case in cases:
        for name, row in targets.items():
            if name != "ios-phone" and row["observations"][case]["iosReference"] != reference[case]["visual"]["reference"]:
                raise ValueError(f"Wrong iOS reference for {name} / {case}")
        for field in ("behavior", "appearance"):
            expected = reference[case]["equivalence"][field]
            if expected in used:
                raise ValueError(f"Reused iOS {field} evidence for {case}")
            used.add(expected)
            for name, row in targets.items():
                if row["observations"][case]["equivalence"][field] != expected:
                    raise ValueError(f"Mismatch with iOS {field} for {name} / {case}")


def _check_review(review, plan):
    _fields(review, ("version", "source", "reviewer", "targets"), "QA review")
    _check_version(review)
    if review["source"] != plan["source"]:
        raise ValueError("QA review is for a different candidate")
    _text(review["reviewer"], "reviewer")
    targets = review["targets"]
    _fields(targets, plan["targets"], "reviewed targets")
    # One binary may be exercised on several devices. Traces must be distinct from every build.
    reserved = {plan["source"]}
    for name, target in targets.items():
        fields = {"identity", "osVersion", "environment", "build", "observations", "delivery"}
        if name in plan["native"]:
            fields.add("native")
        _fields(target, fields, name)
        for field in ("identity", "osVersion", "environment"):
            _text(target[field], f"{name} {field}")
        if not re.search("[0-9]", target["osVersion"]):
            raise ValueError(f"Missing OS version for {name}")
        _digest(target["build"], f"{name} build")
        if target["build"] == plan["source"]:
            raise ValueError(f"Expected a tested build digest distinct from the candidate digest for {name}")
        reserved.add(target["build"])
        _fields(target["observations"], plan["cases"], f"{name} observations")
    pictures = set()
    for name, target in targets.items():
        _delivery(target, name, plan["source"], reserved)
        native = name in plan["native"]
        if native:
            _native(target["native"], plan["native"][name], name, reserved)
        for case, observation in target["observations"].items():
            label = f"{name} / {case}"
            expected = {"result", "observed", "trace", "visual", "equivalence"}
            if name != "ios-phone":
                expected.add("iosReference")
            if case in MEASUREMENTS:
                expected.add("measurements")
            if case == COUNTER:
                expected.add("composers")
            _fields(observation, expected, label)
            if case == COUNTER:
                _counter_readings(observation["composers"], label)
            if case in MEASUREMENTS:
                _measurements(observation["measurements"], case, label)
            _visual(observation["visual"], label)
            visual = observation["visual"]
            check_frame_size(case, visual["width"], visual["height"], label)
            pictures.add(observation["visual"]["capture"])
            pair = observation["equivalence"]
            _fields(pair, ("behavior", "appearance"), label + " equivalence")
            for key, value in pair.items():
                _digest(value, label + " " + key)
            if observation["result"] != "runtime-pass":
                raise ValueError(f"Missing runtime pass for {label}")
            _text(observation["observed"], label)
            trace = observation["trace"]
            _digest(trace, label)
            if trace in reserved:
                raise ValueError(f"Reused trace or artifact for {label}")
            reserved.add(trace)
    _compare_with_ios(targets, plan["cases"], reserved | pictures)
    if reserved & pictures:
        raise ValueError("A screenshot cannot double as the source, tested build or runtime trace")


def read_review(directory, plan, *, report=None):
    """Check the report structure before opening any artifacts named by its fields."""
    _check_plan(plan)
    try:
        data = _read_file(directory, _REVIEW, 8 * 1024 * 1024)
        review = json.loads(data.decode("utf-8"), object_pairs_hook=_unique_object, parse_constant=_invalid_constant)
    except (RecursionError, UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError("Invalid UTF-8 JSON in QA review") from error
    if report is not None:
        report(plan, review)
    _check_review(review, plan)
    return review
