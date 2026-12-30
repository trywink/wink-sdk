#!/usr/bin/env python3
"""Lists the texts of the shared catalogue (ios/Sources/Wink/Localizable.xcstrings) that neither SDK says; exits 1 if any.
`--remove` takes them out of the catalogue."""
import json, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
file = root / "ios/Sources/Wink/Localizable.xcstrings"
catalogue = json.loads(file.read_text())


def literals(source):
    """Every string literal, with what is interpolated in it as `§`."""
    i, found = 0, set()
    def string(i):
        out = ""
        while i < len(source) and source[i] not in '"\n':
            if source.startswith("\\(", i):
                depth, i = 1, i + 2
                while depth and i < len(source):
                    if source[i] == '"':
                        inner, i = string(i + 1)
                        found.add(inner)
                    depth += {"(": 1, ")": -1}.get(source[i : i + 1], 0)
                    i += 1
                out += "§"
            elif source[i] == "\\":
                out += {"n": "\n"}.get(source[i + 1], source[i + 1])
                i += 2
            else:
                out += source[i]
                i += 1
        return out, i
    while (i := source.find('"', i)) >= 0:
        text, i = string(i + 1)
        found.add(text)
        i += 1
    return found


plain = lambda key: re.sub(r"%(?:\d+\$)?(?:lld|@|d)", "§", key)
said = set()
for path in sorted((root / "ios/Sources/Wink").rglob("*.swift")):
    said |= literals(path.read_text())
web = re.sub(r"/\* strings:begin \*/.*?/\* strings:end \*/", "", "\n".join(p.read_text() for p in sorted((root / "web/packages/web/src").glob("*.js"))), flags=re.S)
said |= {plain(m.replace('\\"', '"').replace("\\n", "\n")) for m in re.findall(r'"((?:[^"\\\n]|\\.)*)"', web)}
unused = sorted(k for k in catalogue["strings"] if plain(k) not in said)
if "--remove" in sys.argv:
    text = file.read_text()
    for key in unused:
        start = re.search(r"^    " + re.escape(json.dumps(key, ensure_ascii=False)) + r"\s*:\s*", text, re.M)
        _, end = json.JSONDecoder().raw_decode(text, start.end())
        text = text[: start.start()] + text[end:].lstrip(" ,").removeprefix("\n")
    text = re.sub(r",(\s*\n  \})", r"\1", text)
    left = json.loads(text)["strings"]
    assert left == {k: v for k, v in catalogue["strings"].items() if k not in unused}
    file.write_text(text)
print("\n".join(unused))
sys.exit(1 if unused and "--remove" not in sys.argv else 0)
