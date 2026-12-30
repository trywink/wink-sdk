"""Generate the private 16 kHz mono PCM fixture and check levels observed at the meter."""
import math
from pathlib import Path
import random
import struct
import sys


CASE = "flow.visual-voice-signal"
AMPLITUDES = (
    0, 0, .012, .08, .56, .14, .05, 0, 0, .32, 0, .025, .61, .112, .035, 0, .28, .09, .04, 0,
    0, 0, .39, .19, .015, .065, 0, .12, .33, 0, 0, .05, .22, .076, 0, 0, .4, .2, .08, 0,
)


def windows():
    rng = random.Random(631)
    for index, gain in enumerate(AMPLITUDES):
        samples = []
        for j in range(1280):
            signal = .65 * math.sin(2 * math.pi * (178 + 3 * index) * j / 16000)
            signal += .25 * math.sin(2 * math.pi * 881 * j / 16000) + 0.1 * rng.uniform(-1, 1)
            samples.append(int(32767 * gain * signal))
        yield samples


def check(levels):
    if type(levels) is not list or len(levels) != len(AMPLITUDES):
        raise ValueError("Expected 40 consecutive meter readings")
    for index, (level, samples) in enumerate(zip(levels, windows()), 1):
        power = sum((x / 32768) ** 2 for x in samples) / len(samples)
        expected = max(50, min(1000, int(1000 * (50 + 10 * math.log10(max(power, 1.e-10))) / 45)))
        # Allow small AAC rounding differences. Silent windows must stay at the floor.
        if type(level) is not int or not 50 <= level <= 1000 or abs(expected - level) > (0 if expected == 50 else 5):
            raise ValueError(f"Unexpected voice level in window {index}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: waveform.py NEW_FIXTURE.pcm")
    with Path(sys.argv[1]).open("xb") as output:
        for window in windows():
            output.write(struct.pack("<1280h", *window))
