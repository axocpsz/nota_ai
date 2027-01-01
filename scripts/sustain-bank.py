"""Rebuild sustained FLAC banks from isolated notes. See assets/instruments/CREDITS.md."""
from pathlib import Path
import json
import subprocess
import sys

import numpy as np

RATE = 32000
TARGET = Path(__file__).resolve().parents[1] / "assets/instruments"


def take(path, name):
    key = int(path.stem.split("-")[1])
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path), "-t", "5", "-ac", "1",
        "-ar", str(RATE), "-f", "f32le", "-",
    ])
    signal = np.frombuffer(raw, "<f4").copy()
    onset = np.flatnonzero(abs(signal) > abs(signal).max() * 0.015)[0]
    signal = signal[max(0, onset - 64):]
    # Match the phase of a stable section before crossfading back into it.
    start = int(0.75 * RATE)
    fade = int(0.14 * RATE)
    limit = min(int((4.6 if name == "violin" else 2.7) * RATE), len(signal))
    beginning = signal[start - fade:start]
    tail = signal[limit - fade - RATE // 3:limit]
    energy = np.cumsum(np.r_[0., tail.astype(float) ** 2])
    correlation = np.correlate(tail, beginning) / np.sqrt(
        (energy[fade:] - energy[:-fade]) * np.sum(beginning ** 2) + 1e-16
    )
    end = int(limit - RATE // 3 + correlation.argmax())
    x = signal[:end].copy()
    mix = np.sin(np.linspace(0, np.pi / 2, fade)) ** 2
    x[-fade:] = x[-fade:] * (1 - mix) + beginning * mix
    x[:64] *= np.linspace(0, 1, 64)
    x *= min(0.9 / abs(x).max(), 0.118 / np.sqrt(np.mean(x ** 2)))
    # Correct tuning using the fundamental, even for a stronger second harmonic.
    hz = 440 * 2 ** ((key - 69) / 12)
    excerpt = x[RATE // 4:RATE * 2]
    spectrum = abs(np.fft.rfft(excerpt * np.hanning(len(excerpt)), RATE * 16))
    lo, hi = int(0.96 * hz * 16), int(1.04 * hz * 16)
    peak = lo + spectrum[lo:hi].argmax()
    cents = round(float(1200 * np.log2(peak / (16 * hz))), 2)
    if abs(cents) > 50 or spectrum[peak] < spectrum.max() * 0.1:
        raise ValueError(f"Check tuning of {path}")
    metadata = dict(key=key, count=end, cents=cents, soft=False, loopStart=start)
    return metadata, (x * 32767).astype("<i2").tobytes()


def build(folder):
    index = TARGET / "regions.json"
    regions = json.loads(index.read_text())
    for name, count in (("violin", 14), ("vocal", 17), ("synth", 27)):
        paths = sorted(folder.glob(name + "-*.mp3"), key=lambda p: int(p.stem.split("-")[1]))
        if len(paths) != count:
            raise ValueError(f"Expected {count} isolated notes for {name}")
        entries, buffers = zip(*(take(p, name) for p in paths))
        subprocess.run([
            "ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ac", "1",
            "-ar", str(RATE), "-i", "-", "-map_metadata", "-1", "-bitexact",
            str(TARGET / (name + ".flac")),
        ], input=b"".join(buffers), check=True)
        regions[name] = entries
    index.write_text(json.dumps(regions, indent=2) + "\n")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
