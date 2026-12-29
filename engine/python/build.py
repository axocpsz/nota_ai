"""Build the separate, offline PyInstaller directory from a clean Python 3.12 venv."""

from importlib.metadata import distributions
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

BASE = Path(__file__).resolve().parent
PROJECT = BASE.parents[1]
DIST = PROJECT / "dist"


def notices(destination: Path):
    root = destination / "licenses"
    root.mkdir(exist_ok=True)
    records = []
    for package in distributions():
        name = package.metadata["Name"]
        if name.lower() in {"pip", "lameenc", "soundfile"}:
            continue
        records.append(f"{name} {package.version}")
        for item in package.files or ():
            if not any(folder.endswith(".dist-info") for folder in item.parts):
                continue
            if not (
                item.name.lower().startswith(("licen", "copying", "notice", "authors"))
                or "licenses" in item.parts
            ):
                continue
            source = Path(package.locate_file(item))
            if source.is_file() and ".." not in item.parts:
                target = root / item
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, target)
    python_license = Path(sys.base_prefix) / "LICENSE.txt"
    if python_license.is_file():
        shutil.copyfile(python_license, root / "Python-LICENSE.txt")
    (root / "packages.txt").write_text(
        "\n".join(sorted(records)) + "\n", encoding="utf-8"
    )
    shutil.copyfile(PROJECT / "docs/models/DEMUCS.md", destination / "README.md")


def main():
    if sys.version_info[:2] != (3, 12) or sys.maxsize < 2**32:
        raise SystemExit("Требуется Python 3.12 x64.")
    DIST.mkdir(exist_ok=True)
    folder = DIST / "nota-engine"
    if folder.exists():
        raise SystemExit("Соберите модуль в чистом каталоге dist/nota-engine.")
    with tempfile.TemporaryDirectory() as work:
        subprocess.run(
            [
                sys.executable,
                "-m",
                "PyInstaller",
                "--name",
                "nota-engine",
                "--onedir",
                "--console",
                "--noupx",
                "--collect-binaries",
                "torchaudio",
                "--exclude-module",
                "lameenc",
                "--exclude-module",
                "soundfile",
                "--exclude-module",
                "matplotlib",
                "--exclude-module",
                "IPython",
                "--exclude-module",
                "pytest",
                "--workpath",
                work,
                "--specpath",
                work,
                "--distpath",
                str(DIST),
                str(BASE / "worker.py"),
            ],
            check=True,
        )
        notices(folder)
        executable = folder / (
            "nota-engine.exe" if sys.platform == "win32" else "nota-engine"
        )
        subprocess.run(
            [
                str(executable),
                "--action",
                "list",
                "--models-dir",
                str(Path(work) / "models"),
            ],
            check=True,
        )
        # Exercise the frozen module imports without requesting any weights.
        subprocess.run([str(executable), "--self-test"], check=True)


if __name__ == "__main__":
    main()
