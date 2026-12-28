"""CPU-independent checks, plus opt-in official model tests on synthetic signals."""

from contextlib import contextmanager
import hashlib
from io import BytesIO
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

BASE = Path(__file__).resolve().parents[1] / "python"
sys.path.insert(0, str(BASE))
import catalog  # noqa: E402

CLI = (
    [os.environ["NOTA_ENGINE"]]
    if "NOTA_ENGINE" in os.environ
    else [sys.executable, str(BASE / "worker.py")]
)


def invoke(folder, *args, ok=True):
    process = subprocess.run(
        [*CLI, "--models-dir", str(folder), *args],
        capture_output=True,
        encoding="utf-8",
        timeout=300,
    )
    if process.returncode != (0 if ok else 1):
        raise AssertionError((process.stdout, process.stderr))
    lines = [json.loads(line) for line in process.stdout.splitlines()]
    if lines[-1]["type"] != ("result" if ok else "error"):
        raise AssertionError(lines)
    return lines


class Models(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.sample = b"small synthetic test payload"
        self.model = catalog.Model(
            "test",
            "test",
            "fixture",
            len(self.sample),
            hashlib.sha256(self.sample).hexdigest(),
            (),
        )
        self.final = self.model.path(self.root)
        self.partial = self.final.with_suffix(".part")
        self.progress = []

    @contextmanager
    def response(self, data, status=200, content_range=None):
        with patch("catalog.open_download") as download:
            download.return_value = stream = BytesIO(data)
            stream.status = status
            stream.headers = {}
            if content_range:
                stream.headers["Content-Range"] = content_range
            yield download

    def download(self):
        catalog.download(
            self.model, self.root, lambda *args: self.progress.append(args)
        )

    def test_list_does_not_create_folders_or_require_torch(self):
        folder = self.root / "Модели"
        result = invoke(folder, "--action", "list")[-1]
        self.assertFalse(folder.exists())
        self.assertEqual([len(item["sources"]) for item in result["models"]], [4, 6])
        self.assertTrue(all(not item["installed"] for item in result["models"]))

    def test_cli_rejects_unknown_model_and_missing_weights(self):
        invoke(self.root, "--action", "download", "--model", "../invalid", ok=False)
        invoke(self.root, "--action", "verify", "--model", "htdemucs", ok=False)

    def test_installs_verified_bytes_only_and_deletes_specific_model(self):
        with self.response(self.sample):
            self.download()
        self.assertEqual(catalog.verified_bytes(self.model, self.root), self.sample)
        self.assertTrue(catalog.describe(self.model, self.root)["installed"])
        self.assertEqual(self.progress[-1], ("verify", 1, "cpu"))
        other = self.root / "other.th"
        other.write_bytes(b"untouched")
        catalog.delete(self.model, self.root)
        self.assertFalse(self.final.exists())
        self.assertEqual(other.read_bytes(), b"untouched")

    def test_can_resume_an_interrupted_download(self):
        with self.response(self.sample[:8]):
            with self.assertRaises(ValueError):
                self.download()
        self.assertEqual(catalog.describe(self.model, self.root)["downloaded"], 8)
        size = len(self.sample)
        with self.response(
            self.sample[8:], 206, f"bytes 8-{size - 1}/{size}"
        ) as download:
            self.download()
            download.assert_called_once_with(self.model, 8)
        self.assertTrue(catalog.valid(self.model, self.final))

    def test_server_ignoring_range_starts_over(self):
        self.partial.write_bytes(b"previous")
        with self.response(self.sample):
            self.download()
        self.assertEqual(self.final.read_bytes(), self.sample)

    def test_incomplete_response_and_bad_content_range_are_rejected(self):
        self.partial.write_bytes(b"prefix")
        with self.response(b"data", 206, "bytes 7-10/11"):
            with self.assertRaises(ValueError):
                self.download()
        self.assertEqual(self.partial.read_bytes(), b"prefix")
        self.assertFalse(self.final.exists())

    def test_corrupt_content_is_never_installed_or_deserialized(self):
        bad = b"A" * len(self.sample)
        with self.response(bad):
            with self.assertRaises(ValueError):
                self.download()
        self.assertFalse(self.final.exists())
        self.assertFalse(self.partial.exists())
        self.final.write_bytes(bad)
        with self.assertRaises(ValueError):
            catalog.verified_bytes(self.model, self.root)

    def test_rejects_hardlinked_partial_files(self):
        other = self.root / "unrelated.dat"
        other.write_bytes(b"private")
        try:
            self.partial.hardlink_to(other)
        except OSError:
            self.skipTest("Filesystem does not support hard links")
        with self.assertRaises(ValueError):
            self.download()
        self.assertEqual(other.read_bytes(), b"private")

    def test_refuses_to_overwrite_an_existing_output_folder(self):
        source = self.root / "empty.wav"
        source.touch()
        invoke(
            self.root,
            "--action",
            "separate",
            "--model",
            "htdemucs",
            "--input",
            str(source),
            "--output",
            str(self.root),
            ok=False,
        )
        self.assertEqual(list(self.root.iterdir()), [source])


@unittest.skipUnless(
    os.getenv("NOTA_TEST_MODELS"),
    "Optional scientific evaluation requires verified Demucs weights",
)
class LiveModels(unittest.TestCase):
    def test_two_windows_on_cpu(self):
        folder = Path(os.environ["NOTA_TEST_MODELS"]).resolve()
        for model in catalog.MODELS.values():
            with self.subTest(model=model.id), tempfile.TemporaryDirectory() as work:
                source = Path(work) / "Генератор.wav"
                output = Path(work) / "Дорожки"
                rate = 48000 if model.id.endswith("_6s") else 44100
                channels = 1 if rate == 48000 else 2
                with wave.open(str(source), "wb") as stream:
                    stream.setparams((channels, 2, rate, 0, "NONE", ""))
                    data = b"".join(
                        struct.pack(
                            "<h", int(18000 * math.sin(2 * math.pi * 220 * i / rate))
                        )
                        * channels
                        for i in range(round(2.4 * rate))
                    )
                    stream.writeframes(data)
                lines = invoke(
                    folder,
                    "--action",
                    "separate",
                    "--model",
                    model.id,
                    "--input",
                    str(source),
                    "--output",
                    str(output),
                    "--device",
                    "cpu",
                    "--profile",
                    "economy",
                )
                result = lines[-1]
                self.assertEqual(result["device"], "cpu")
                self.assertEqual(
                    tuple(s["name"] for s in result["stems"]), model.sources
                )
                progress = [
                    p["fraction"] for p in lines if p.get("stage") == "separate"
                ]
                self.assertGreaterEqual(len(progress), 3)
                self.assertEqual(progress, sorted(progress))
                self.assertEqual(progress[-1], 1)
                nonzero = False
                for item in result["stems"]:
                    with wave.open(item["path"], "rb") as stem:
                        self.assertEqual(stem.getframerate(), 44100)
                        self.assertEqual(stem.getnchannels(), 2)
                        self.assertEqual(stem.getnframes(), 105840)
                        nonzero |= any(stem.readframes(105840))
                self.assertTrue(nonzero)


if __name__ == "__main__":
    unittest.main()
