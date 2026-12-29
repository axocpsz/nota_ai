"""Inspect a downloaded GitHub Actions artifact without extracting or running it."""

import argparse
from hashlib import file_digest
from pathlib import Path, PurePosixPath
from struct import unpack_from
from zipfile import ZipFile

ROOT = "nota-engine/"
EXE = ROOT + "nota-engine.exe"
REQUIRED = {
    EXE,
    ROOT + "README.md",
    ROOT + "licenses/packages.txt",
    ROOT + "_internal/python312.dll",
    ROOT + "_internal/torch/lib/torch_cpu.dll",
}
LICENSES = {
    "demucs",
    "dora_search",
    "torch",
    "torchaudio",
    "numpy",
    "julius",
    "einops",
    "omegaconf",
    "openunmix",
    "psutil",
}


def check_pe(header):
    if not header.startswith(b"MZ") or len(header) < 64:
        raise ValueError("Отсутствует заголовок исполняемого файла Windows.")
    start = unpack_from("<I", header, 60)[0]
    if header[start : start + 6] != b"PE\0\0\x64\x86":
        raise ValueError("Пакет предназначен для другой архитектуры.")


def inspect(path: Path):
    with ZipFile(path) as archive:
        names = set()
        licenses = set()
        for item in archive.infolist():
            name = item.filename
            parts = PurePosixPath(name).parts
            if (
                not name.startswith(ROOT)
                or ".." in parts
                or "\\" in name
                or ":" in name
            ):
                raise ValueError(f"Недопустимый путь в архиве {name}")
            if item.is_dir():
                continue
            if name.lower().endswith((".th", ".onnx", ".ckpt", ".safetensors")):
                raise ValueError(f"В пакет попали веса модели {name}")
            if name in names:
                raise ValueError(f"Повторяющийся файл {name}")
            if name in REQUIRED and not item.file_size:
                raise ValueError(f"Пустой файл {name}")
            names.add(name)
            if (
                name.startswith(ROOT + "licenses/")
                and len(parts) >= 4
                and parts[-1].lower().startswith("licen")
                and item.file_size
            ):
                licenses.add(parts[2].split("-")[0].lower())
        if missing := REQUIRED - names:
            raise ValueError(f"Нет обязательных файлов {sorted(missing)}")
        if missing := LICENSES - licenses:
            raise ValueError(f"Отсутствуют лицензии {sorted(missing)}")
        with archive.open(EXE) as binary:
            check_pe(binary.read(4096))
        if damaged := archive.testzip():
            raise ValueError(f"Повреждён файл {damaged}")
    return len(names)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--sha256")
    args = parser.parse_args()
    with args.archive.open("rb") as stream:
        checksum = file_digest(stream, "sha256").hexdigest()
    if args.sha256 and args.sha256.lower().removeprefix("sha256:") != checksum:
        raise ValueError("Хеш архива не совпадает с GitHub Actions.")
    count = inspect(args.archive)
    print(f"Windows x64 • {count} файлов • SHA-256 {checksum}")


if __name__ == "__main__":
    main()
