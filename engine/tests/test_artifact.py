"""Small in-memory-like fixtures for validating Windows artifact structure."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from check_artifact import EXE, LICENSES, REQUIRED, ROOT, inspect


class Packaging(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.archive = Path(folder.name) / "module.zip"
        header = bytearray(128)
        header[:2] = b"MZ"
        header[60] = 64
        header[64:70] = b"PE\0\0\x64\x86"
        self.entries = {path: b"test" for path in REQUIRED}
        self.entries[EXE] = header
        for item in LICENSES:
            self.entries[f"{ROOT}licenses/{item}-1.dist-info/licenses/LICENSE"] = (
                b"test"
            )

    def write(self):
        with ZipFile(self.archive, "w") as archive:
            for path, data in self.entries.items():
                archive.writestr(path, data)

    def test_onedir_structure(self):
        self.write()
        self.assertEqual(inspect(self.archive), len(self.entries))

    def test_rejects_missing_license(self):
        del self.entries[ROOT + "licenses/demucs-1.dist-info/licenses/LICENSE"]
        self.write()
        with self.assertRaisesRegex(ValueError, "demucs"):
            inspect(self.archive)

    def test_rejects_wrong_architecture(self):
        self.entries[EXE][68:70] = b"\x4c\x01"
        self.write()
        with self.assertRaisesRegex(ValueError, "архитектуры"):
            inspect(self.archive)

    def test_rejects_weights_and_foreign_paths(self):
        for path in ("outside", ROOT + "../secret", ROOT + "subdir/model.th"):
            with self.subTest(path=path):
                self.entries[path] = b"test"
                self.write()
                with self.assertRaises(ValueError):
                    inspect(self.archive)
                del self.entries[path]
