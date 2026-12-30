"""Check the Unity Inbox in Gamma and Linear with the English two-row fixture.

Pass top-down RGBA8 frames for compact, hidpi and 3x, then optionally
--regular followed by the 390 x 844 frame. Use standard type, the
never-connected notice and a completed reply showing "just now".
For --empty, select To send with no pending items on the 1x compact fixture.
For --quota, pass the three compact scales with 100% or 60% remaining.
"""
import argparse
from pathlib import Path


def check(path, scale, regular=False, empty=False, quota=False):
    pixels = path.read_bytes()
    width, height = (390, 844) if regular else (320 * scale, 568 * scale)
    if len(pixels) != width * height * 4:
        raise ValueError(f"{path}: expected {width} by {height} RGBA8")

    def region(x, y, w, h):
        for row in range(y * scale, (y + h) * scale):
            for col in range(x * scale, (x + w) * scale):
                start = 4 * (row * width + col)
                yield pixels[start:start + 4]

    # The title and independently drawn close mask share the iOS ink colour.
    # Allow quantisation at the linear framebuffer boundary.
    close_x = width // scale - 65
    for name, x in (("Inbox", 34), ("close", close_x)):
        samples = list(region(x, 33, 54 if name == "Inbox" else 22, 26))
        ink = (22, 22, 29, 255)
        matches = sum(all(abs(a - b) <= 2 for a, b in zip(pixel, ink)) for pixel in samples)
        if matches < 4 * scale * scale or not any(min(p[:3]) > 220 for p in samples):
            raise ValueError(f"{path}: wrong {name} ink or position at {scale}x")

    def letters(x, y, w, h):
        return sum(max(p[:3]) < 180 for p in region(x, y, w, h)) >= 5 * scale * scale

    if empty:
        # The "Nothing in the queue" message spans both halves below the tabs.
        if not letters(88, 158, 66, 24) or not letters(166, 158, 66, 24):
            raise ValueError(f"{path}: missing empty queue message")
        return

    if quota:
        # Count neutral dark ink only, excluding the green cloud and coloured arrows.
        dark = sum(max(p[:3]) < 120 and max(p[:3]) - min(p[:3]) < 25
                   for p in region(134, 35, 32, 22))
        if dark < 20 * scale * scale:
            raise ValueError(f"{path}: missing compact quota")

    # The second row begins at y=281. Check the right half of the single
    # status line, or the second line of the wrapped compact timestamp.
    if not letters(92, 317, 70, 16) or letters(92, 336, 66, 14) == regular:
        raise ValueError(f"{path}: missing or misplaced reply status")
    if regular and not letters(188, 319, 44, 16):
        raise ValueError(f"{path}: truncated reply timestamp")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("frames", type=Path, nargs=3)
    parser.add_argument("--regular", type=Path)
    parser.add_argument("--empty", type=Path)
    parser.add_argument("--quota", type=Path, nargs=3, action="append", default=[])
    args = parser.parse_args()
    try:
        for density, frame in enumerate(args.frames, 1):
            check(frame, density)
        if args.regular:
            check(args.regular, 1, regular=True)
        if args.empty:
            check(args.empty, 1, empty=True)
        for group in args.quota:
            for density, frame in enumerate(group, 1):
                check(frame, density, quota=True)
    except (OSError, ValueError) as error:
        parser.error(str(error))
