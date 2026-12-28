"""Small, fixed catalogue. No URLs, filenames or Python objects come from the GUI."""

from dataclasses import dataclass
import hashlib
from pathlib import Path
import shutil
import stat
from typing import Callable
from urllib.request import HTTPRedirectHandler, Request, build_opener


@dataclass(frozen=True)
class Model:
    id: str
    name: str
    file: str
    size: int
    sha256: str
    sources: tuple[str, ...]

    @property
    def url(self):
        return "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/" + self.file

    def path(self, folder: Path) -> Path:
        return folder / f"nota-model-{self.sha256}.th"


FOUR = ("drums", "bass", "other", "vocals")
MODELS = {
    entry.id: entry
    for entry in (
        Model(
            "htdemucs",
            "HT Demucs • 4",
            "955717e8-8726e21a.th",
            84_141_911,
            "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4",
            FOUR,
        ),
        Model(
            "htdemucs_6s",
            "HT Demucs • 6",
            "5c90dfd2-34c22ccb.th",
            54_996_327,
            "34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd",
            FOUR + ("guitar", "piano"),
        ),
    )
}
LICENSE = "Только для научных целей • код MIT"
TERMS = "https://github.com/facebookresearch/demucs/issues/327#issuecomment-1134828611"
Progress = Callable[[str, float, str], None]


def regular_size(path: Path) -> int:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return 0
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError("Ссылки и специальные файлы для моделей не поддерживаются.")
    return info.st_size


def valid(model: Model, path: Path) -> bool:
    if regular_size(path) != model.size:
        return False
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest() == model.sha256


def verified_bytes(model: Model, folder: Path) -> bytes:
    # Deserialize only the exact bytes that passed validation, never reopen the file.
    path = model.path(folder)
    if regular_size(path) == model.size:
        with path.open("rb") as source:
            data = source.read(model.size + 1)
        if len(data) == model.size and hashlib.sha256(data).hexdigest() == model.sha256:
            return data
    raise ValueError("Модель отсутствует или повреждена. Загрузите её заново.")


def describe(model: Model, folder: Path) -> dict:
    path = model.path(folder)
    installed = valid(model, path)
    downloaded = model.size if installed else regular_size(path.with_suffix(".part"))
    return dict(
        id=model.id,
        name=model.name,
        size=model.size,
        downloaded=min(downloaded, model.size),
        installed=installed,
        url=model.url,
        sha256=model.sha256,
        license=LICENSE,
        terms=TERMS,
        sources=model.sources,
    )


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Неожиданное перенаправление при загрузке модели.")


def open_download(model: Model, offset: int):
    headers = {"Accept-Encoding": "identity"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    return build_opener(NoRedirect()).open(
        Request(model.url, headers=headers), timeout=45
    )


def download(model: Model, folder: Path, progress: Progress) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    target = model.path(folder)
    partial = target.with_suffix(".part")
    if valid(model, target):
        progress("verify", 1, "cpu")
        return
    offset = regular_size(partial)
    if offset >= model.size:
        if valid(model, partial):
            partial.replace(target)
            progress("verify", 1, "cpu")
            return
        partial.unlink()
        offset = 0
    if shutil.disk_usage(folder).free < model.size - offset:
        raise ValueError("Недостаточно места в выбранной папке моделей.")
    with open_download(model, offset) as response:
        if response.status == 200:
            # A server ignoring Range sends the complete model. Never append it.
            partial.unlink(missing_ok=True)
            offset = 0
        elif response.status == 206:
            expected = f"bytes {offset}-{model.size - 1}/{model.size}"
            if response.headers.get("Content-Range") != expected:
                raise ValueError("Сервер вернул неверный диапазон байтов.")
        else:
            raise ValueError("Сервер отказался передать модель.")
        total = response.headers.get("Content-Length")
        if total and int(total) != model.size - offset:
            raise ValueError("Размер файла модели не совпадает с каталогом.")
        progress("download", offset / model.size, "cpu")
        if offset == 0:
            partial.unlink(missing_ok=True)
        with partial.open("ab" if offset else "xb") as out:
            if out.tell() != offset:
                raise ValueError("Файл загрузки изменился. Повторите операцию.")
            while chunk := response.read(512 * 1024):
                if offset + len(chunk) > model.size:
                    raise ValueError("Ответ сервера превышает размер модели.")
                out.write(chunk)
                offset += len(chunk)
                progress("download", offset / model.size, "cpu")
    if offset != model.size:
        raise ValueError("Загрузка прервана. Можно продолжить с сохранённой позиции.")
    progress("verify", 0, "cpu")
    if not valid(model, partial):
        partial.unlink(missing_ok=True)
        raise ValueError("SHA-256 не совпадает. Полученный файл отклонён.")
    partial.replace(target)
    progress("verify", 1, "cpu")


def delete(model: Model, folder: Path) -> None:
    target = model.path(folder)
    for path in (target, target.with_suffix(".part")):
        regular_size(path)
        path.unlink(missing_ok=True)
