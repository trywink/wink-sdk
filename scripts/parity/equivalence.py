"""Compare private iOS and target QA observations. This does not verify pixels or runtime provenance."""

import argparse
from decimal import Decimal, InvalidOperation
from fractions import Fraction
import hashlib
import json
import os
from pathlib import Path
import re
import stat


_LIMIT = 8 * 1024 * 1024
_BINDING = ("source", "case", "width", "height")
_BOX = ("x", "y", "width", "height")
_CONTROL = ("id", "parent", "role", "text", "state", *_BOX, "style")
VIEWPORTS = {
    "flow.visual-inbox-compact": (320, 568),
    "flow.visual-inbox-regular": (390, 844),
    "flow.visual-inbox-3x": (320, 568),
    "flow.visual-inbox-hidpi": (320, 568),
    "flow.visual-composer-fit": (692, 344),
}


def _require(condition, path):
    if not condition:
        raise ValueError(f"Invalid observation at {path}")


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON field")
    return result


def _number(token):
    # Bound expansion before constructing an exact rational, including for e-notation.
    if len(token) > 1024:
        raise ValueError("Oversized number")
    number = Decimal(token)
    if not number.is_finite() or abs(number.as_tuple().exponent) > 1024:
        raise ValueError("Invalid number")
    return Fraction(number)


def _read(path, label, directory):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not 0 < info.st_size <= _LIMIT:
                raise ValueError("Invalid file")
            data = stream.read(_LIMIT + 1)
            if len(data) != info.st_size or os.fstat(fd).st_mtime_ns != info.st_mtime_ns:
                raise ValueError("Observation changed")
        doc = json.loads(data.decode("utf-8"), object_pairs_hook=_unique, parse_float=_number, parse_constant=_number)
        return (info.st_dev, info.st_ino), doc
    except (OSError, ValueError, InvalidOperation, RecursionError):
        # Even a parser error, a duplicate field name or an OS filename can contain private text.
        raise ValueError(f"Cannot read valid {label} JSON") from None


def _fields(value, names, path):
    _require(type(value) is dict, path)
    for name in names:
        _require(name in value, f"{path}.{name}")
    _require(len(value) == len(names), path)


def _string(value, path, *, literal=False):
    _require(type(value) is str and (literal or (value.isprintable() and value.strip())), path)
    _require(not re.search(r"[\x00\ud800-\udfff]", value), path)


def _items(value, path):
    _require(type(value) is list and value, path)
    return enumerate(value)


def _controls(items, path, viewport):
    seen = set()
    for i, control in _items(items, path):
        loc = f"{path}[{i}]"
        _fields(control, _CONTROL, loc)
        for key in ("id", "role", "state", "style", "text"):
            _string(control[key], f"{loc}.{key}", literal=key == "text")
        _require(control["id"] not in seen, loc + ".id")
        parent = control["parent"]
        _require(parent is None or (type(parent) is str and parent in seen), loc + ".parent")
        seen.add(control["id"])
        for key in _BOX:
            _require(type(control[key]) in (int, Fraction), f"{loc}.{key}")
        for origin, extent in (("x", "width"), ("y", "height")):
            _require(0 <= control[origin] < viewport[extent], f"{loc}.{origin}")
            _require(0 < control[extent] <= viewport[extent] - control[origin], f"{loc}.{extent}")
        # A JSON number has one canonical spelling here, independent of precision and exponent notation.
        for key in _BOX:
            control[key] = str(control[key])


# Minimum ordered observations from the shared fixtures. These are assertions
# about measured effects. Never generate an observation from these expectations.
REQUIRED_STEPS = {
    "control.send": [("send", "host.tasks=1", "host.markedCapture=1", "inbox.sameTask=1")],
    "control.discard": [("discard-capture", "draft.empty=1", "host.tasks=0"),
                        ("discard-video", "draft.empty=1", "host.tasks=0")],
    "flow.discard-before-send": [("preview", "host.tasks=0"), ("discard", "draft.empty=1"),
                                 ("send", "host.tasks=1", "host.newTextOnly=1", "host.files=0")],
    "flow.microphone-denied": [("deny-microphone", "audio.starts=0", "draft.intact=1"),
                               ("send", "host.textIntact=1", "host.files=0")],
    "flow.sealed-round-trip": [("send", "host.opened=1", "relay.plaintextMatches=0"),
                               ("reply", "device.opened=1", "relay.plaintextMatches=0")],
    "flow.weekly-quota": [("exhaust-media", "media.waiting=1", "text.delivered=1"),
                          ("exhaust-text", "text.waiting=1", "media.delivered=1"),
                          ("renew", "media.resumed=1", "text.resumed=1", "media.waiting=0", "text.waiting=0")],
    "flow.quota-accounting": [("send-capture-voice", "media.debit=1", "text.debit=0"),
                              ("send-text", "media.debit=0", "text.debit=1"),
                              ("check-second-channel", "balances.match=1", "inbox.match=1")],
}


def _outcomes(doc, label):
    # A later receipt can expose a duplicate that was invisible at the tap.
    # Carry only cumulative invariants forward. Draft state, waiting categories
    # and per-operation debits can legitimately change after a step.
    persistent = {"inbox.sameTask", "host.tasks", "host.markedCapture", "host.files", "audio.starts", "relay.plaintextMatches"}
    steps = doc["steps"]
    rules = REQUIRED_STEPS.get(doc["case"], ())
    expectations = {}
    position = -1
    for action, *required in rules:
        found = [i for i, step in enumerate(steps) if step["action"] == action]
        _require(len(found) == 1 and found[0] > position, label + ".action." + action)
        position = found[0]
        expectations[position] = {effect.partition("=")[0]: effect for effect in required}
    active = {}
    for i, step in enumerate(steps):
        current = expectations.get(i, {})
        active.update((key, value) for key, value in current.items() if key in persistent)
        for key, expected in (active | current).items():
            values = [effect for effect in step["effects"] if effect.startswith(key + "=")]
            if key in current or values:
                _require(values == [expected], f"{label}.steps[{i}].effects." + key)


def _validate(doc, label):
    _fields(doc, ("version", "target", *_BINDING, "steps"), label)
    _require(type(doc["version"]) is int and doc["version"] == 1, label + ".version")
    for key in ("target", "case"):
        _require(type(doc[key]) is str and re.fullmatch(r"[a-z0-9]+(?:[.-][a-z0-9]+)*", doc[key]), f"{label}.{key}")
    _require((doc["target"] == "ios-phone") == (label == "reference"), label + ".target")
    source = doc["source"]
    _require(type(source) is str and re.fullmatch(r"[a-f0-9]{64}", source)
             and source not in ("0" * 64, hashlib.sha256(b"").hexdigest()), label + ".source")
    for key in ("width", "height"):
        _require(type(doc[key]) is int and 1 <= doc[key] <= 16384, f"{label}.{key}")
    viewport = VIEWPORTS.get(doc["case"])
    if viewport:
        _require((doc["width"], doc["height"]) == viewport, label + ".viewport")
    for i, step in _items(doc["steps"], label + ".steps"):
        path = f"{label}.steps[{i}]"
        _fields(step, ("action", "effects", "controls"), path)
        _string(step["action"], path + ".action")
        for j, effect in _items(step["effects"], path + ".effects"):
            _string(effect, f"{path}.effects[{j}]")
        _controls(step["controls"], path + ".controls", doc)
    _outcomes(doc, label)


def _match(left, right, path):
    if type(left) is list:
        if len(left) != len(right):
            raise ValueError(f"Mismatch at {path}.length")
        for i, (a, b) in enumerate(zip(left, right)):
            _match(a, b, f"{path}[{i}]")
    elif type(left) is dict:
        for key in left:  # Both documents have already passed the closed schema.
            _match(left[key], right[key], f"{path}.{key}")
    elif left != right:
        raise ValueError(f"Mismatch at {path}")


def compare(reference, candidate, *, directory=None, expected=None):
    first, ios = _read(reference, "reference", directory)
    second, target = _read(candidate, "candidate", directory)
    if first == second:
        raise ValueError("Supply two independent observations")
    _validate(ios, "reference")
    _validate(target, "candidate")
    if expected is not None:
        for field in ("source", "target", "case"):
            _match(expected[field], target[field], field)
    binding = {key: ios[key] for key in _BINDING}
    for key in _BINDING:
        _match(ios[key], target[key], key)
    _match(ios["steps"], target["steps"], "steps")

    result = {}
    for domain, keys in (("behavior", ("action", "effects")), ("appearance", ("controls",))):
        steps = [{key: step[key] for key in keys} for step in ios["steps"]]
        payload = json.dumps({**binding, "steps": steps}, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        prefix = f"wink-equivalence-v1\0{domain}\0".encode("ascii")
        result[domain] = hashlib.sha256(prefix + payload.encode("utf-8")).hexdigest()
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    try:
        print(json.dumps(compare(**vars(parser.parse_args()))))
    except ValueError as error:
        parser.exit(1, f"Observation comparison failed: {error}\n")
