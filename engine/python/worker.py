"""One request per process. stdout is reserved for UTF-8 JSON Lines."""

import argparse
from contextlib import redirect_stdout
import json
from pathlib import Path
import sys

from catalog import MODELS, delete, describe, download, valid


def send(kind: str, **fields):
    line = json.dumps({"type": kind, **fields}, ensure_ascii=False, allow_nan=False)
    print(line, file=sys.__stdout__, flush=True)


def progress(stage: str, fraction: float, device: str):
    send("progress", stage=stage, fraction=fraction, device=device)


class Arguments(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(f"Недопустимые аргументы. {message}")


def directory(path: str) -> Path:
    item = Path(path)
    if not item.is_absolute():
        raise ValueError("Укажите полный путь.")
    return item.resolve()


def parse(argv):
    parser = Arguments(allow_abbrev=False)
    parser.add_argument("--models-dir", type=directory, required=True)
    parser.add_argument(
        "--action",
        choices=("list", "verify", "download", "delete", "separate"),
        required=True,
    )
    parser.add_argument("--model", choices=MODELS)
    parser.add_argument("--input", type=directory)
    parser.add_argument("--output", type=directory)
    parser.add_argument("--device", choices=("cpu", "auto", "cuda"), default="auto")
    parser.add_argument(
        "--profile", choices=("economy", "balanced", "quality"), default="balanced"
    )
    parser.add_argument("--vram-mb", type=int, default=4096)
    parser.add_argument("--ram-mb", type=int, default=8192)
    args = parser.parse_args(argv)
    if args.action != "list" and not args.model:
        raise ValueError("Не выбрана модель разделения.")
    if args.action == "separate":
        if not args.input or not args.output:
            raise ValueError("Укажите WAV и новую папку результата.")
        if args.ram_mb < 2048 or args.vram_mb < 0:
            raise ValueError("Нужно от 2048 МБ оперативной памяти.")
    return args


def run(args) -> dict:
    folder = args.models_dir
    model = MODELS.get(args.model)
    if args.action == "separate":
        from separate import separate

        return separate(args, model, progress)
    if args.action == "download":
        download(model, folder, progress)
    elif args.action == "delete":
        delete(model, folder)
    elif args.action == "verify":
        progress("verify", 0, "cpu")
        if not valid(model, model.path(folder)):
            raise ValueError(
                "Загрузите модель заново. Файл отсутствует или SHA-256 не совпадает."
            )
        progress("verify", 1, "cpu")
    return {"models": [describe(item, folder) for item in MODELS.values()]}


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        # Keep logs emitted by PyTorch and plugins out of the protocol.
        with redirect_stdout(sys.stderr):
            if sys.argv[1:] == ["--self-test"]:
                from separate import self_test

                result = self_test()
            else:
                result = run(parse(sys.argv[1:]))
        send("result", **result)
        return 0
    except Exception as exc:
        send("error", message=str(exc) or type(exc).__name__)
        return 1


if __name__ == "__main__":
    from multiprocessing import freeze_support

    freeze_support()
    sys.exit(main())
