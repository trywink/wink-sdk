"""Synthetic visual regressions with no private screen data."""

from pathlib import Path
import tempfile
import unittest

from pixels import compare, check_detail


class FrameTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.old = Path(work.name) / "reference"
        self.new = Path(work.name) / "capture"
        self.image = b"\x00\x00\x00\xff" * 7 + b"\x04\xe1\x3b\xff"
        self.old.write_bytes(self.image)
        self.new.write_bytes(self.image)

    def test_exact_capture_and_dimensions(self):
        same = compare(self.old, self.new, 4, 2)
        self.assertEqual(same["reference"], same["capture"])
        self.assertNotEqual(same["capture"], compare(self.old, self.new, 2, 4)["capture"])

    def test_invisible_or_displaced_icon_is_a_regression(self):
        for changed in (self.image[:-1] + b"\x00", self.image[-4:] + self.image[:-4]):
            self.new.write_bytes(changed)
            with self.assertRaisesRegex(ValueError, "Visual mismatch"):
                compare(self.old, self.new, 4, 2)

    def test_reused_blank_truncated_and_impossible_frames_fail(self):
        for width, height in ((0, 2), (-4, -2), (16385, 1), (8192, 8192), (3, 2)):
            self.assertRaises(ValueError, compare, self.old, self.new, width, height)
        self.assertRaises(ValueError, compare, self.old, self.old, 4, 2)
        for data in (bytes([0, 0, 0, 1, 1, 1, 1, 1]) * 4, self.image[:-1], self.image + b"\0", b"\xff" * 32, b"\xff\0\xff\0" * 7 + b"\0" * 4):
            self.old.write_bytes(data)
            self.new.write_bytes(data)
            self.assertRaises(ValueError, compare, self.old, self.new, 4, 2)


class DetailTests(unittest.TestCase):
    def setUp(self):
        # Alternating synthetic edges put ink in both test regions.
        self.low = bytes([0, 0, 0, 255, 255, 255, 255, 255] * 8)
        self.text = (0, 0, 2, 4)
        self.icon = (2, 0, 2, 4)

    def verify(self, levels):
        row = b"".join(bytes((level, level, level, 255)) for level in levels)
        check_detail(self.low, row * 8, 4, 4, self.text, self.icon)

    def test_native_edges_and_independent_regions(self):
        self.verify([0, 20, 200, 190, 0, 40, 223, 255])
        with self.assertRaisesRegex(ValueError, "icon"):
            self.verify([0, 20, 200, 190, 0, 0, 255, 255])

    def test_duplicated_pixels_and_linear_interpolation_are_rejected(self):
        for row in ([0, 0, 255, 255] * 2, [15, 15, 220, 220] * 2, [0, 64, 191, 191, 64, 64, 191, 255]):
            with self.assertRaisesRegex(ValueError, "text"):
                self.verify(row)

    def test_full_frame_match_does_not_excuse_upscaled_type(self):
        with tempfile.TemporaryDirectory() as work:
            low, reference, current = (Path(work) / name for name in ("low", "reference", "current"))
            low.write_bytes(self.low)
            repeated = (bytes([0, 0, 0, 255]) * 2 + bytes([255] * 8)) * 16
            reference.write_bytes(repeated)
            current.write_bytes(repeated)
            self.assertEqual(compare(reference, current, 8, 8)["height"], 8)
            with self.assertRaisesRegex(ValueError, "Upscaled text"):
                compare(reference, current, 8, 8, low, self.text, self.icon)

    def test_invisible_rgb_variations_cannot_establish_detail(self):
        def image(width, invisible):
            return bytes(c for y in range(width) for x in range(width)
                         for c in (50 * x % 255, 12 * y, 8, 0 if invisible and y < width - 1 else 255))

        for low, high in ((True, True), (True, False), (False, True)):
            with self.assertRaisesRegex(ValueError, "blank text"):
                check_detail(image(4, low), image(8, high), 4, 4, (0, 0, 2, 2), (2, 0, 2, 2))
        with self.assertRaisesRegex(ValueError, "blank icon"):
            check_detail(image(4, True), image(8, True), 4, 4, (0, 2, 4, 2), (2, 0, 2, 2))

    def test_empty_or_overlapping_samples_cannot_establish_detail(self):
        for icon in (self.text, (-1, 0, 2, 4), (2, 1, 2, 4), (2, 0, 0, 4)):
            with self.assertRaises(ValueError):
                check_detail(self.low, self.low * 4, 4, 4, self.text, icon)
        with self.assertRaisesRegex(ValueError, "blank"):
            self.verify([255] * 8)


class SwatchTests(unittest.TestCase):
    def test_exact_png_and_opaque_interiors(self):
        import struct
        import zlib
        from swatches import fixture, check

        data = fixture()
        self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
        chunks = {}
        while len(data) > 8:
            size, name = struct.unpack(">I4s", data[8:16])
            body = data[16:16 + size]
            self.assertEqual(zlib.crc32(name + body), struct.unpack(">I", data[16 + size:20 + size])[0])
            chunks[name] = body
            data = data[size + 12:]
        self.assertEqual(list(chunks), [b"IHDR", b"sRGB", b"IDAT", b"IEND"])
        self.assertEqual(chunks[b"IHDR"], struct.pack(">IIBBBBB", 64, 64, 8, 6, 0, 0, 0))
        self.assertEqual(chunks[b"sRGB"], b"\0")
        rows = zlib.decompress(chunks[b"IDAT"])
        self.assertEqual(len(rows), 64 * 257)
        self.assertEqual(rows[::257], bytes(64))
        pixels = b"".join(rows[i + 1:i + 257] for i in range(0, len(rows), 257))
        self.assertEqual(check(pixels), {"swatches": 4, "changedSwatches": 0})
        for i, value in enumerate(("42566eff", "ff4182ff", "f4f1edff", "15161bff")):
            start = (8 + 32 * (i % 2) + 64 * (8 + 32 * (i // 2))) * 4
            self.assertEqual(pixels[start:start + 4].hex(), value)
            for channel in range(4):
                altered = bytearray(pixels)
                altered[start + channel] ^= 1
                self.assertRaises(ValueError, check, altered)
        for size in (pixels[:-1], pixels + b"\0"):
            self.assertRaises(ValueError, check, size)


class TripleDensityTests(unittest.TestCase):
    @staticmethod
    def rows(values):
        return b"".join(bytes((v, v, v, 255)) for v in values) * len(values)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.low, self.middle, self.reference, self.actual = (Path(tmp.name) / n for n in ("one", "two", "ref", "actual"))
        self.low.write_bytes(self.rows([0, 255, 0, 255]))
        self.middle.write_bytes(self.rows([0, 20, 200, 190, 0, 40, 223, 255]))
        self.native = [0, 6, 43, 207, 240, 198, 57, 14, 82, 205, 241, 252]

    def check(self, values):
        for path in (self.reference, self.actual):
            path.write_bytes(self.rows(values))
        return compare(self.reference, self.actual, 12, 12, self.low, (0, 0, 2, 4), (2, 0, 2, 4), self.middle)

    def test_two_specks_per_region_does_not_prove_native_detail(self):
        for scale in (2, 3):
            frame = bytearray(self.rows(([0] * scale + [255] * scale) * 2))
            for x in (0, 2 * scale):
                frame[4 * x] = 128
                frame[4 * (x + 4 * scale * scale)] = 128
            self.reference.write_bytes(frame)
            self.actual.write_bytes(frame)
            with self.subTest(scale=scale), self.assertRaisesRegex(ValueError, "Upscaled text"):
                compare(self.reference, self.actual, 4 * scale, 4 * scale, self.low,
                        (0, 0, 2, 4), (2, 0, 2, 4), self.middle if scale == 3 else None)

    def test_native_dimensions_and_both_sources_required(self):
        self.assertEqual(self.check(self.native)["width"], 12)
        with self.assertRaisesRegex(ValueError, "both 1x and 2x"):
            compare(self.reference, self.actual, 12, 12, two_x=self.middle)
        self.middle.write_bytes(self.low.read_bytes())
        with self.assertRaisesRegex(ValueError, "dimensions"):
            self.check(self.native)

    def test_enlarged_from_either_density_even_with_matching_reference(self):
        for row in ([0, 0, 0, 255, 255, 255] * 2, [0, 0, 85, 170, 255, 170, 85, 0, 85, 170, 255, 255],
                    [0, 0, 20, 200, 200, 190, 0, 0, 40, 223, 223, 255],
                    [0, 20, 20, 200, 190, 190, 0, 40, 40, 223, 255, 255],
                    [0, 10, 50, 170, 195, 158, 32, 20, 71, 193, 239, 255]):
            with self.subTest(row=row), self.assertRaisesRegex(ValueError, "Upscaled text"):
                self.check(row)

    def test_sharp_type_does_not_mask_a_resized_icon(self):
        with self.assertRaisesRegex(ValueError, "Upscaled icon"):
            self.check(self.native[:6] + [32, 20, 71, 193, 239, 255])
