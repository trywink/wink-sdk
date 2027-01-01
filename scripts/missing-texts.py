#!/usr/bin/env python3
"""Lists the texts an SDK says that are not in the shared catalogue (ios/Sources/Wink/Localizable.xcstrings): both say the same
thing with the same words. Exits 1 if any."""
import json, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
catalogue = json.loads((root / "ios/Sources/Wink/Localizable.xcstrings").read_text())["strings"]
web = "\n".join(p.read_text() for p in sorted((root / "web/packages/web/src").glob("*.js")))
# What only a browser has to say.
WEB = {
    "This link belongs to another project. Request a new code on your Mac.",
    "Wink needs HTTPS to pair. Open this page with an https:// address.",
    "Delivery unconfirmed",
    "File unavailable",
    "Attachments are missing on this device. Nothing was resent.",
    "Play",
    "Pause",
    "This browser blocks the storage Wink needs to pair. Allow cookies and site data for this page.",
    "Choose this window, not the whole screen.",
}
PLACE = re.compile(r"%(?:\d+\$)?(lld|@|d)")
plain = lambda key: PLACE.sub("§", key)
found = []


def said(source):
    """The texts given to L("…"), with what is interpolated in them as `§`."""
    for match in re.finditer(r'\bL\("', source):
        i, out = match.end(), ""
        while source[i] != '"':
            if source.startswith("\\(", i):
                i, depth = i + 2, 1
                while depth:
                    depth += {"(": 1, ")": -1}.get(source[i], 0)
                    i += 1
                out += "§"
            elif source[i] == "\\":
                out += {"n": "\n"}.get(source[i + 1], source[i + 1])
                i += 2
            else:
                out += source[i]
                i += 1
        yield out


keys = {plain(k) for k in catalogue}
for path in sorted((root / "ios/Sources").rglob("*.swift")):
    found += [f"{path.name} says what is in no catalogue: {t}" for t in said(path.read_text()) if t not in keys]
found += [f"the web says what is in no catalogue: {t}" for t in said(web) if plain(t) not in keys | WEB]
found += [f"no longer said by the web: {t}" for t in WEB - set(said(web))]
# Why a task failed: a code that each SDK says with the same words.
ios = dict(re.findall(r'case "(\w+)":\s*L\("(.*?)"\)', (root / "ios/Sources/Wink/Queue/FailureReason.swift").read_text()))
both = dict(re.findall(r'(\w+): "(.*?)"', re.search(r"const FAILED = \{(.*?)\};", web, re.S).group(1)))
found += [f"the SDKs do not say the same of {code}" for code in ios.keys() | both.keys() if ios.get(code) != both.get(code)]
print("\n".join(sorted(set(found))))
sys.exit(1 if found else 0)
