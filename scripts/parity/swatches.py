"""Generate the opaque PNG fixture or check its four interiors in an unscaled RGBA crop."""
import argparse
import json
from pathlib import Path
import stat
import struct
import zlib


COLOURS = tuple(bytes.fromhex(value + "ff") for value in ("42566e", "ff4182", "f4f1ed", "15161b"))


def chunk(name, body):
    return struct.pack(">I", len(body)) + name + body + struct.pack(">I", zlib.crc32(name + body))


def fixture():
    # Declare sRGB explicitly. No resizing, premultiplication or platform colour defaults.
    rows = b"".join((b"\0" + COLOURS[i] * 32 + COLOURS[i + 1] * 32) * 32 for i in (0, 2))
    dimensions = struct.pack(">IIBBBBB", 64, 64, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", dimensions) + chunk(b"sRGB", b"\0")
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def check(pixels):
    if len(pixels) != 64 * 64 * 4:
        raise ValueError("Expected a 64 by 64 physical pixel sRGB RGBA8 crop")
    for i, colour in enumerate(COLOURS):
        x, y = 8 + (i % 2) * 32, 8 + (i // 2) * 32
        for row in range(y, y + 16):
            start = (64 * row + x) * 4
            if pixels[start:start + 64] != colour * 16:
                raise ValueError(f"Incorrect colour in swatch {i + 1} at row {row}")
    return {"swatches": 4, "changedSwatches": 0}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("generate", "check"))
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    try:
        if args.action == "generate":
            with args.path.open("xb") as stream:
                stream.write(fixture())
        else:
            if not stat.S_ISREG(args.path.lstat().st_mode):
                raise ValueError("Supply a regular file")
            with args.path.open("rb") as stream:
                print(json.dumps(check(stream.read(64 * 64 * 4 + 1))))
    except (OSError, ValueError) as error:
        parser.exit(1, f"Swatch check failed: {error}\n")
