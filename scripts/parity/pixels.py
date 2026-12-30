"""Compare two private, tightly packed sRGB RGBA8 frames. Print only evidence digests."""

import argparse
import hashlib
import json
from pathlib import Path
import stat
import struct


def frame(path, size):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size != size:
        raise ValueError("Expected a regular RGBA frame of the specified dimensions")
    with path.open("rb") as stream:
        pixels = stream.read(size + 1)
    return validate_frame(pixels, size)


def validate_frame(pixels, size):
    if len(pixels) != size:
        raise ValueError("Frame size changed during comparison")
    if pixels.count(pixels[:4]) == size // 4 or not any(pixels[3::4]):
        raise ValueError("A blank frame cannot establish visual parity")
    # Hidden RGB and differences lost during alpha compositing cannot prove detail.
    if min(pixels[3::4]) < 255:
        first = _visible(pixels, 0)
        if not any(_visible(pixels, i) != first for i in range(4, size, 4)):
            raise ValueError("A visually blank frame cannot establish visual parity")
    return pixels


def _regions(width, height, text, icon):
    for name, rect in (("text", text), ("icon", icon)):
        if not rect or len(rect) != 4 or any(type(value) is not int for value in rect):
            raise ValueError(f"Expected {name} bounds in the 1x frame")
        x, y, w, h = rect
        if not (x >= 0 and y >= 0 and w > 0 and h > 0 and x + w <= width and y + h <= height):
            raise ValueError(f"Invalid {name} bounds")
    x, y, w, h = text
    left, top, wide, tall = icon
    if x < left + wide and left < x + w and y < top + tall and top < y + h:
        raise ValueError("Text and icon regions must be separate")


def _visible(frame, index):
    # A transparent pixel's hidden RGB is not detail. Compare premultiplied samples
    # here only. The reference hash and full-frame comparison still use original bytes.
    r, g, b, a = frame[index:index + 4]
    return ((r * a + 127) // 255, (g * a + 127) // 255, (b * a + 127) // 255, a)


def _sample(low, high, width, height, rect, label):
    # At 2x, each output pixel centre is a quarter texel from the nearest 1x centre.
    # Check both common scaling paths. The original, full 2x pixel comparison is exact.
    x, y, w, h = rect
    minimum = max(3, (w * h + 99) // 100)
    # Require detail across distinct logical pixels. A single speck can affect
    # every comparison against the first pixel of a replicated block.
    replicated, linear = set(), set()
    flat_low = flat_high = True
    first = _visible(low, 4 * (y * width + x))
    start = _visible(high, 4 * (2 * y * 2 * width + 2 * x))
    for j in range(2 * y, 2 * (y + h)):
        row = j // 2
        other = min(height - 1, max(0, row + (1 if j % 2 else -1)))
        for i in range(2 * x, 2 * (x + w)):
            col = i // 2
            side = min(width - 1, max(0, col + (1 if i % 2 else -1)))
            a, b = 4 * (row * width + col), 4 * (row * width + side)
            c, d = 4 * (other * width + col), 4 * (other * width + side)
            target = 4 * (j * 2 * width + i)
            block = 4 * (row * 2 * 2 * width + col * 2)
            sample, value = _visible(low, a), _visible(high, target)
            flat_low &= sample == first
            flat_high &= value == start
            if len(replicated) < minimum and value != _visible(high, block):
                replicated.add((row, col))
            if len(linear) < minimum:
                neighbours = zip(sample, _visible(low, b), _visible(low, c), _visible(low, d), value)
                if not all(abs(16 * v - (9 * centre + 3 * (side_x + side_y) + corner)) <= 16
                             for centre, side_x, side_y, corner, v in neighbours):
                    linear.add((row, col))
            if len(replicated) >= minimum and len(linear) >= minimum and not (flat_low or flat_high):
                return
    if flat_low or flat_high:
        raise ValueError(f"Unexpected blank {label} region")
    raise ValueError(f"Upscaled {label} region at 2x")


def check_detail(low, high, width, height, text, icon):
    _regions(width, height, text, icon)
    for name, rect in (("text", text), ("icon", icon)):
        _sample(low, high, width, height, rect, name)


def _axis(index, scale, size):
    # Map a 3x output pixel centre to a 1x or 2x input, in sixths of a pixel.
    left, weight = divmod((2 * index + 1) * scale - 3, 6)
    return max(0, left), min(size - 1, left + 1), weight


def _sample_three(source, actual, width, height, rect, label, scale):
    x, y, w, h = rect
    minimum = max(3, (w * h + 99) // 100)
    stride = width * scale
    nearest, linear, blocks = set(), set(), set()
    for j in range(3 * y, 3 * (y + h)):
        top, bottom, dy = _axis(j, scale, height * scale)
        for i in range(3 * x, 3 * (x + w)):
            left, right, dx = _axis(i, scale, stride)
            value = _visible(actual, 4 * (j * 3 * width + i))
            cell = j // 3, i // 3
            if len(blocks) < minimum and value != _visible(actual, 4 * ((j - j % 3) * 3 * width + i - i % 3)):
                blocks.add(cell)
            if len(nearest) < minimum or len(linear) < minimum:
                a, b, c, d = (_visible(source, 4 * (row * stride + col))
                              for row in (top, bottom) for col in (left, right))
                # Include either tie convention at the middle of a 2-to-3 group.
                if len(nearest) < minimum and not any(value == pixel for pixel, wx, wy in (
                        (a, 6 - dx, 6 - dy), (b, dx, 6 - dy), (c, 6 - dx, dy), (d, dx, dy)
                    ) if wx >= 3 and wy >= 3):
                    nearest.add(cell)
                if len(linear) < minimum and not all(abs(36 * v - ((6 - dy) * ((6 - dx) * p + dx * q) +
                                               dy * ((6 - dx) * r + dx * s))) <= 36
                                 for p, q, r, s, v in zip(a, b, c, d, value)):
                    linear.add(cell)
            if min(len(blocks), len(nearest), len(linear)) >= minimum:
                return
    raise ValueError(f"Upscaled {label} region at 3x (checked against {scale}x)")


def check_triple(low, middle, high, width, height, text, icon):
    check_detail(low, middle, width, height, text, icon)
    for name, rect in (("text", text), ("icon", icon)):
        for scale, source in ((1, low), (2, middle)):
            _sample_three(source, high, width, height, rect, name, scale)


def compare(reference, candidate, width, height, one_x=None, text=None, icon=None, two_x=None):
    if reference.samefile(candidate):
        raise ValueError("Supply the approved reference and a separate runtime capture")
    return compare_frames(frame, reference, candidate, width, height, one_x, text, icon, two_x)


def compare_frames(load, reference, candidate, width, height, one_x=None, text=None, icon=None, two_x=None):
    if (type(width) is not int or type(height) is not int
            or not (1 <= width <= 16384 and 1 <= height <= 16384 and width * height <= 33554432)):
        raise ValueError("Invalid visual dimensions")
    size = width * height * 4
    expected = load(reference, size)
    actual = load(candidate, size)
    if actual != expected:
        first = next(i for i, (a, b) in enumerate(zip(expected, actual)) if a != b) // 4
        raise ValueError(f"Visual mismatch at column {first % width}, row {first // width}")
    if two_x is not None:
        if one_x is None or width % 3 or height % 3:
            raise ValueError("Supply both 1x and 2x frames and corresponding 3x dimensions")
        check_triple(load(one_x, size // 9), load(two_x, size // 9 * 4), actual,
                     width // 3, height // 3, text, icon)
    elif one_x is not None or text is not None or icon is not None:
        if one_x is None or width % 2 or height % 2:
            raise ValueError("Supply the corresponding 1x frame and even 2x dimensions")
        check_detail(load(one_x, size // 4), actual, width // 2, height // 2, text, icon)
    header = b"wink-rgba8-v1\0" + struct.pack(">II", width, height)
    digest = hashlib.sha256(header)
    digest.update(actual)
    return {"width": width, "height": height, "reference": digest.hexdigest(), "capture": digest.hexdigest()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--width", type=int, required=True)
    parser.add_argument("--height", type=int, required=True)
    parser.add_argument("--one-x", type=Path, help="independent 1x capture of the same view")
    parser.add_argument("--two-x", type=Path, help="also supply an independent 2x frame when checking a 3x candidate")
    for region in ("text", "icon"):
        parser.add_argument("--" + region, type=int, nargs=4, metavar=("X", "Y", "W", "H"), help="region in the 1x capture")
    try:
        print(json.dumps(compare(**vars(parser.parse_args()))))
    except (OSError, ValueError) as error:
        parser.exit(1, f"Frame comparison failed: {error}\n")
