#!/usr/bin/env python3
"""Wink's icons and mark, one source for iOS and the web.

Reads the line icons of the design (brand/icons/*.svg; measures in brand/SPECS.md), the four the design has not drawn
(reply, copy, chevron-left and chevron-right: Lucide, ISC, https://lucide.dev, lucide-static 1.80.0) and the mark
(brand/), turns every shape into an absolute path of only M, L, C and Z (arcs, circles, rects and quadratics become
cubic curves), and writes:

- ui/icons.json                      the table (kept in git; the icons' source from then on)
- ios/Sources/Wink/Design/Icons.swift    the same table for the iOS SDK (generated: do not edit)
- web/packages/web/src/icons.js      the web SDK: the block between `/* icons:begin */` and `/* icons:end */`

    python3 scripts/icons.py --from <folder with lucide-static's icons/*.svg>   rebuild ui/icons.json, then the outputs
    python3 scripts/icons.py                                                    the outputs from ui/icons.json
    python3 scripts/icons.py --check                                            exit 1 when an output differs (ParityTests)
"""
import json, math, os, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
TABLE = root / "ui/icons.json"
SWIFT = root / "ios/Sources/Wink/Design/Icons.swift"
JS = root / "web/packages/web/src/icons.js"

DESIGN = root / "brand/icons"
# Our name → the design's file (brand/icons). Each is drawn in a 24×24 box with a 2-wide round stroke, unless `fill`.
DRAWN = {
    "capture": "camera", "draw": "pencil", "erase": "eraser", "chat": "chat", "queue": "tray", "close": "close",
    "voice": "mic", "send": "send", "check": "check", "alert": "alert",
}
# Our name → Lucide's, for what the design has not drawn.
LUCIDE = {"reply": "reply", "copy": "copy", "chevron-left": "chevron-left", "chevron-right": "chevron-right"}
# The design's record.svg is a ring and a pink dot, and stop.svg a filled square: split here, with its geometry. Play
# (on a video's thumbnail) is ours.
OWN = {
    "record": {"svg": '<circle cx="12" cy="12" r="8"/>'},
    "dot": {"svg": '<circle cx="12" cy="12" r="4"/>', "fill": True},
    "stop": {"svg": '<rect x="7" y="7" width="10" height="10" rx="2"/>', "fill": True},
    "play": {"svg": '<path d="M8 5.5 Q8 4 9.3 4.75 L18.7 10.7 Q20 11.5 18.7 12.3 L9.3 18.25 Q8 19 8 17.5 Z"/>', "fill": True},
}
MARK_SQUARE = "M11 8 H70 C82 8 92 18 92 30 V70 C92 82 82 92 70 92 H30 C18 92 8 82 8 70 V11 Q8 8 11 8 Z"
MARK_W = "M20 33 Q24 56 33 67 Q39 50 48 40 Q54 56 63 67 Q67 57 70 49"
MARK_SCALE = 0.66  # translate(51 51) scale(.66) translate(-50 -50)
MARK_X = "M38 38 L64 64 M64 38 L38 64"  # «Close»: the mark's place, pink, with this ✕ stroked 8 (SPECS.md)


def mark_point(x, y):
    return (51 + (x - 50) * MARK_SCALE, 51 + (y - 50) * MARK_SCALE)


def num(v):
    v = round(v, 3)
    text = f"{v:.3f}".rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


TOKEN = re.compile(r"[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")


def arc_to_cubics(x1, y1, rx, ry, phi, large, sweep, x2, y2):
    """SVG arc (endpoint form) → cubic curves, by the spec's conversion to centre form (F.6.5)."""
    if (x1, y1) == (x2, y2):
        return []
    if rx == 0 or ry == 0:
        return [((x1, y1), (x2, y2), (x2, y2))]
    rx, ry = abs(rx), abs(ry)
    cphi, sphi = math.cos(math.radians(phi)), math.sin(math.radians(phi))
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cphi * dx + sphi * dy, -sphi * dx + cphi * dy
    lam = (x1p ** 2) / (rx ** 2) + (y1p ** 2) / (ry ** 2)
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num_ = rx ** 2 * ry ** 2 - rx ** 2 * y1p ** 2 - ry ** 2 * x1p ** 2
    den = rx ** 2 * y1p ** 2 + ry ** 2 * x1p ** 2
    coef = math.sqrt(max(0, num_ / den)) * (-1 if large == sweep else 1)
    cxp, cyp = coef * rx * y1p / ry, -coef * ry * x1p / rx
    cx, cy = cphi * cxp - sphi * cyp + (x1 + x2) / 2, sphi * cxp + cphi * cyp + (y1 + y2) / 2

    def angle(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a

    t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not sweep and dt > 0:
        dt -= 2 * math.pi
    elif sweep and dt < 0:
        dt += 2 * math.pi
    parts = max(1, math.ceil(abs(dt) / (math.pi / 2) - 1e-9))
    step = dt / parts
    k = 4 / 3 * math.tan(step / 4)
    out = []

    def at(t):
        return (cx + rx * math.cos(t) * cphi - ry * math.sin(t) * sphi, cy + rx * math.cos(t) * sphi + ry * math.sin(t) * cphi)

    def d(t):
        return (-rx * math.sin(t) * cphi - ry * math.cos(t) * sphi, -rx * math.sin(t) * sphi + ry * math.cos(t) * cphi)

    t = t1
    for _ in range(parts):
        p0, p3 = at(t), at(t + step)
        d0, d3 = d(t), d(t + step)
        out.append(((p0[0] + k * d0[0], p0[1] + k * d0[1]), (p3[0] - k * d3[0], p3[1] - k * d3[1]), p3))
        t += step
    return out


def path_to_absolute(d, transform=None):
    """Any SVG path data → [("M", x, y) | ("L", x, y) | ("C", x1, y1, x2, y2, x, y) | ("Z",)]."""
    tokens = TOKEN.findall(d)
    out, i = [], 0
    x = y = sx = sy = 0.0
    last_c = last_q = None
    cmd = None

    def nums(n):
        nonlocal i
        vals = [float(v) for v in tokens[i:i + n]]
        i += n
        return vals

    while i < len(tokens):
        if re.fullmatch(r"[A-Za-z]", tokens[i]):
            cmd = tokens[i]
            i += 1
        rel = cmd.islower()
        c = cmd.upper()
        ox, oy = (x, y) if rel else (0.0, 0.0)
        if c == "Z":
            out.append(("Z",))
            x, y = sx, sy
            last_c = last_q = None
            continue
        if c == "M":
            a, b = nums(2)
            x, y = ox + a, oy + b
            sx, sy = x, y
            out.append(("M", x, y))
            cmd = "l" if rel else "L"  # following pairs are lines
            last_c = last_q = None
        elif c == "L":
            a, b = nums(2)
            x, y = ox + a, oy + b
            out.append(("L", x, y))
            last_c = last_q = None
        elif c == "H":
            (a,) = nums(1)
            x = ox + a if rel else a
            out.append(("L", x, y))
            last_c = last_q = None
        elif c == "V":
            (b,) = nums(1)
            y = oy + b if rel else b
            out.append(("L", x, y))
            last_c = last_q = None
        elif c in "CS":
            if c == "C":
                a1, b1, a2, b2, a, b = nums(6)
                c1 = (ox + a1, oy + b1)
            else:
                a2, b2, a, b = nums(4)
                c1 = (2 * x - last_c[0], 2 * y - last_c[1]) if last_c else (x, y)
            c2, end = (ox + a2, oy + b2), (ox + a, oy + b)
            out.append(("C", *c1, *c2, *end))
            last_c, last_q = c2, None
            x, y = end
        elif c in "QT":
            if c == "Q":
                a1, b1, a, b = nums(4)
                q = (ox + a1, oy + b1)
            else:
                a, b = nums(2)
                q = (2 * x - last_q[0], 2 * y - last_q[1]) if last_q else (x, y)
            end = (ox + a, oy + b)
            c1 = (x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y))
            c2 = (end[0] + 2 / 3 * (q[0] - end[0]), end[1] + 2 / 3 * (q[1] - end[1]))
            out.append(("C", *c1, *c2, *end))
            last_q, last_c = q, None
            x, y = end
        elif c == "A":
            rx, ry, phi, large, sweep, a, b = nums(7)
            end = (ox + a, oy + b)
            for c1, c2, p in arc_to_cubics(x, y, rx, ry, phi, int(large), int(sweep), *end):
                out.append(("C", *c1, *c2, *p))
            x, y = end
            last_c = last_q = None
    if transform:
        moved = []
        for seg in out:
            if seg[0] == "Z":
                moved.append(seg)
                continue
            pts = [transform(seg[k], seg[k + 1]) for k in range(1, len(seg), 2)]
            moved.append((seg[0], *[v for p in pts for v in p]))
        out = moved
    return out


def write(segments):
    return " ".join(s[0] + ("" if s[0] == "Z" else " " + " ".join(num(v) for v in s[1:])) for s in segments)


ATTR = re.compile(r'([\w-]+)="([^"]*)"')


def shapes_to_path(svg):
    """The drawing elements of an SVG (path, circle, rect, line, polyline, polygon) → one path string."""
    parts = []
    for tag, attrs in re.findall(r"<(path|circle|ellipse|rect|line|polyline|polygon)\b([^>]*)/?>", svg):
        a = {k: v for k, v in ATTR.findall(attrs)}
        f = lambda k, default=0.0: float(a.get(k, default))
        if tag == "path":
            d = a["d"]
        elif tag in ("circle", "ellipse"):
            cx, cy = f("cx"), f("cy")
            rx, ry = (f("r"), f("r")) if tag == "circle" else (f("rx"), f("ry"))
            d = f"M{cx - rx} {cy} A{rx} {ry} 0 1 1 {cx + rx} {cy} A{rx} {ry} 0 1 1 {cx - rx} {cy} Z"
        elif tag == "rect":
            x, y, w, h = f("x"), f("y"), f("width"), f("height")
            rx = f("rx", a.get("ry", 0))
            ry = f("ry", rx)
            rx, ry = min(rx, w / 2), min(ry, h / 2)
            if rx == 0:
                d = f"M{x} {y} H{x + w} V{y + h} H{x} Z"
            else:
                d = (f"M{x + rx} {y} H{x + w - rx} A{rx} {ry} 0 0 1 {x + w} {y + ry} V{y + h - ry} "
                     f"A{rx} {ry} 0 0 1 {x + w - rx} {y + h} H{x + rx} A{rx} {ry} 0 0 1 {x} {y + h - ry} "
                     f"V{y + ry} A{rx} {ry} 0 0 1 {x + rx} {y} Z")
        elif tag == "line":
            d = f"M{f('x1')} {f('y1')} L{f('x2')} {f('y2')}"
        else:
            pts = a["points"].replace(",", " ").split()
            d = "M" + " L".join(f"{pts[k]} {pts[k + 1]}" for k in range(0, len(pts), 2)) + (" Z" if tag == "polygon" else "")
        parts.append(write(path_to_absolute(d)))
    return " ".join(parts)


def build(source):
    icons = {}
    for ours, theirs in sorted(DRAWN.items()):
        icons[ours] = {"d": shapes_to_path((DESIGN / f"{theirs}.svg").read_text()), "design": theirs}
    for ours, theirs in sorted(LUCIDE.items()):
        icons[ours] = {"d": shapes_to_path((source / f"{theirs}.svg").read_text()), "lucide": theirs}
    for ours, spec in sorted(OWN.items()):
        icons[ours] = {"d": shapes_to_path(spec["svg"])}
        if spec.get("fill"):
            icons[ours]["fill"] = True
    dot = mark_point(77, 32)
    return {
        "about": "Wink's icons and mark, drawn the same on iOS and the web. Generated by scripts/icons.py (see there); "
                 "ios/Sources/Wink/Design/Icons.swift and web/packages/web/src/icons.js carry copies, checked by ParityTests.",
        "license": "Line icons: Wink's own (brand/icons), except reply, copy, chevron-left and chevron-right: Lucide "
                   "(ISC), lucide-static 1.80.0, https://lucide.dev. Mark: Wink's own (brand/).",
        "icons": {"box": 24, "stroke": 2, "lineCap": "round", "lineJoin": "round", "shapes": dict(sorted(icons.items()))},
        "mark": {
            "box": 100,
            "square": write(path_to_absolute(MARK_SQUARE)),
            "w": write(path_to_absolute(MARK_W, transform=mark_point)),
            "wStroke": float(num(11 * MARK_SCALE)), "wStrokeSmall": float(num(15 * MARK_SCALE)),
            "dot": {"cx": float(num(dot[0])), "cy": float(num(dot[1])), "r": float(num(9 * MARK_SCALE)), "rSmall": float(num(11.5 * MARK_SCALE))},
            "smallBelow": 32,
            "x": write(path_to_absolute(MARK_X)), "xStroke": 8,
            "about": "The square in markBody, the W stroked in markGlyph with round caps and joins, the dot in accent (SPECS.md: "
                     "ink and paper in light, paper and ink in dark). Below `smallBelow` points use the small version (thicker W, "
                     "bigger dot). «Close» is the square in accent with `x` stroked `xStroke` in onAccent.",
        },
    }


def swift(table):
    i, m = table["icons"], table["mark"]
    lines = [
        "// Generated by scripts/icons.py from ui/icons.json: do not edit. Wink's icons and mark, the same as the web SDK's.",
        "// Line icons: Wink's own (brand/icons), except reply, copy, chevron-left and chevron-right: Lucide (ISC), lucide-static",
        "// 1.80.0, https://lucide.dev.",
        "// swift-format-ignore-file",
        "",
        "enum WinkIcons {",
        "    /// Each icon's path in a `box`×`box` square, only absolute M, L, C and Z; stroked `stroke` wide with round caps and",
        "    /// joins, or filled when it is in `filled`.",
        f"    static let box: Double = {i['box']}",
        f"    static let stroke: Double = {i['stroke']}",
        "    static let paths: [String: String] = [",
    ]
    for name, shape in i["shapes"].items():
        lines.append(f'        "{name}": "{shape["d"]}",')
    lines += [
        "    ]",
        "    static let filled: Set<String> = [" + ", ".join(f'"{n}"' for n, s in i["shapes"].items() if s.get("fill")) + "]",
        "",
        "    /// The mark in a 100×100 square: the square (markBody), the W stroked (markGlyph) and the dot (accent); «Close» is",
        "    /// the square in accent with `x` stroked `xStroke` (onAccent).",
        "    enum Mark {",
        f"        static let box: Double = {m['box']}",
        f'        static let square = "{m["square"]}"',
        f'        static let w = "{m["w"]}"',
        f"        static let wStroke: Double = {m['wStroke']}",
        f"        static let wStrokeSmall: Double = {m['wStrokeSmall']}",
        f"        static let dot = (x: {m['dot']['cx']}, y: {m['dot']['cy']}, r: {m['dot']['r']}, rSmall: {m['dot']['rSmall']})",
        f"        /// Below this size, in points, the small version (thicker W, bigger dot).",
        f"        static let smallBelow: Double = {m['smallBelow']}",
        f'        static let x = "{m["x"]}"',
        f"        static let xStroke: Double = {m['xStroke']}",
        "    }",
        "}",
        "",
    ]
    return "\n".join(lines)


def js_block(table):
    compact = {"icons": {k: v for k, v in table["icons"].items()}, "mark": {k: v for k, v in table["mark"].items() if k != "about"}}
    for shape in compact["icons"]["shapes"].values():
        shape.pop("lucide", None)
        shape.pop("design", None)
    data = json.dumps(compact, ensure_ascii=False, sort_keys=True)
    return f"/* icons:begin */\n// biome-ignore format: scripts/icons.py writes it.\nconst ICONS = {data};\n/* icons:end */"


def main():
    args = sys.argv[1:]
    if "--from" in args:
        table = build(pathlib.Path(args[args.index("--from") + 1]))
        TABLE.write_text(json.dumps(table, ensure_ascii=False, indent=2) + "\n")
    table = json.loads(TABLE.read_text())
    for file in (SWIFT.parent, JS):
        if not file.exists():
            sys.exit(f"{file} is missing")
    wanted_swift = swift(table)
    js = JS.read_text()
    wanted_js, blocks = re.subn(r"/\* icons:begin \*/.*?/\* icons:end \*/", lambda _: js_block(table), js, flags=re.S)
    if blocks != 1:
        sys.exit(f"{JS} has no icons block")
    if "--check" in args:
        ok = SWIFT.exists() and SWIFT.read_text() == wanted_swift and wanted_js == js
        sys.exit(0 if ok else 1)
    SWIFT.write_text(wanted_swift)
    JS.write_text(wanted_js)
    print(f"{len(table['icons']['shapes'])} icons and the mark → {os.path.relpath(SWIFT, root)}, {os.path.relpath(JS, root)}")


if __name__ == "__main__":
    main()
