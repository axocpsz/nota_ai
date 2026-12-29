"""Verified Demucs inference. Bounded WAV chunks with linear overlap-add."""

from contextlib import ExitStack
from fractions import Fraction
from io import BytesIO
from math import gcd
import os
from pathlib import Path
import shutil
import wave

from catalog import Model, Progress, verified_bytes

RATE = 44_100
# Segment duration, crossfade duration and CPU thread cap.
PROFILES = {
    "economy": (2, 0.25, 2),
    "balanced": (5, 0.5, 4),
    "quality": (7.8, 1.5, 6),
}


def load(model: Model, folder: Path):
    import torch
    import numpy as np
    from demucs.htdemucs import HTDemucs
    from demucs.states import load_model

    blob = verified_bytes(model, folder)
    # PyTorch 2.8 restricted loader, with the extra types in the pinned files.
    with torch.serialization.safe_globals(
        [
            HTDemucs,
            Fraction,
            np.dtype,
            np.dtypes.Float64DType,
            (np._core.multiarray.scalar, "numpy.core.multiarray.scalar"),
        ]
    ):
        package = torch.load(BytesIO(blob), map_location="cpu", weights_only=True)
    if package["klass"] is not HTDemucs:
        raise ValueError("Неверная архитектура модели.")
    net = load_model(package).eval()
    if (
        tuple(net.sources) != model.sources
        or net.samplerate != RATE
        or net.audio_channels != 2
    ):
        raise ValueError("Несовместимый формат выходных дорожек.")
    return net


def choose_device(name: str, vram_mb: int):
    import torch

    if name == "cpu":
        return "cpu"
    try:
        if not torch.cuda.is_available():
            raise RuntimeError(
                "Установите CUDA-вариант модуля и совместимый драйвер NVIDIA."
            )
        major, minor = torch.cuda.get_device_capability()
        # A cubin for sm_60 works on sm_61, not vice versa. A real operation
        # follows because advertised compute capability alone is insufficient.
        supported = torch.cuda.get_arch_list()
        if not any(f"sm_{major}{n}" in supported for n in range(minor + 1)):
            raise RuntimeError(f"Сборка PyTorch не поддерживает sm_{major}{minor}.")
        free, total = torch.cuda.mem_get_info()
        budget = min(free - 512 * 2**20, vram_mb * 2**20)
        if budget < 1536 * 2**20:
            raise RuntimeError("Для CUDA выделено слишком мало видеопамяти.")
        torch.cuda.set_per_process_memory_fraction(min(1.0, budget / total))
        torch.zeros(8, device="cuda").sum().item()
        return "cuda"
    except (RuntimeError, AssertionError, OSError) as exc:
        if name == "cuda":
            raise ValueError(f"CUDA недоступна. {exc}") from exc
        return "cpu"


def check_memory(ram_mb):
    import psutil

    if psutil.Process().memory_info().rss > ram_mb * 2**20:
        raise MemoryError("Превышен лимит памяти. Выберите экономичный профиль.")


def read_pcm(source, start, length):
    import julius
    import numpy as np
    import torch

    rate = source.getframerate()
    channels = source.getnchannels()
    first = start * rate // RATE
    stop = min(source.getnframes(), ((start + length) * rate + RATE - 1) // RATE)
    source.setpos(first)
    data = np.frombuffer(source.readframes(stop - first), dtype="<i2")
    if len(data) != (stop - first) * channels:
        raise ValueError("WAV повреждён или обрезан.")
    frame = torch.from_numpy(data.astype("float32")).view(-1, channels).t() / 32768
    if rate != RATE:
        frame = julius.resample_frac(frame, rate, RATE, full=True)
    frame = frame[:, :length]
    if frame.shape[1] < length:
        frame = torch.nn.functional.pad(frame, (0, length - frame.shape[1]))
    return frame.expand(2, -1).contiguous()


def predict(net, pcm, device):
    import torch

    ref = pcm.mean(0)
    scale = ref.std(unbiased=False)
    if scale < 1e-6:
        # Opposite phases can cancel in mono.
        scale = pcm.std(unbiased=False)
    if scale < 1e-6:
        return torch.zeros(len(net.sources), 2, pcm.shape[1])
    center = ref.mean()
    with torch.no_grad():
        frame = ((pcm - center) / scale)[None].to(device)
        stems = net.to(device)(frame)[0].cpu() * scale + center / len(net.sources)
    if not torch.isfinite(stems).all():
        raise ValueError("Модель вернула некорректный звук.")
    return stems


def separate(args, model: Model, progress: Progress) -> dict:
    if not args.input.is_file() or args.input.suffix.lower() != ".wav":
        raise ValueError("Для разделения требуется WAV PCM16.")
    if args.output.exists() and (
        not args.output.is_dir() or any(args.output.iterdir())
    ):
        raise ValueError("Для результата выберите новую или пустую папку.")
    with wave.open(str(args.input), "rb") as source:
        rate = source.getframerate()
        if (
            source.getnchannels() not in (1, 2)
            or source.getsampwidth() != 2
            or source.getcomptype() != "NONE"
            or not 8000 <= rate <= 192000
            or gcd(rate, RATE) < 100
        ):
            raise ValueError("Нужен WAV PCM16 моно или стерео со стандартной частотой.")
        count = round(source.getnframes() * RATE / rate)
        if count < 1 or count * 4 > 2**32 - 128:
            raise ValueError("Пустой WAV или превышен лимит формата WAV.")
        args.output.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(args.output).free < (count * 4 + 128) * len(model.sources):
            raise ValueError("Недостаточно места для дорожек WAV.")
        progress("load", 0, "cpu")
        import torch

        duration, fade, threads = PROFILES[args.profile]
        if args.ram_mb < 4096:
            duration, fade, threads = PROFILES["economy"]
        torch.set_num_threads(min(threads, os.cpu_count() or 1))
        device = choose_device(args.device, args.vram_mb)
        net = load(model, args.models_dir)
        net.segment = Fraction(str(duration))
        check_memory(args.ram_mb)
        progress("load", 1, device)
        segment = round(duration * RATE)
        overlap = round(fade * RATE)
        hop = segment - overlap
        ramp = torch.linspace(0, 1, overlap)
        tail = None
        stems = []
        with ExitStack() as stack:
            outputs = []
            for name in model.sources:
                path = args.output / f"{name}.wav"
                stream = stack.enter_context(path.open("xb"))
                output = stack.enter_context(wave.open(stream, "wb"))
                output.setparams((2, 2, RATE, count, "NONE", "not compressed"))
                outputs.append(output)
                stems.append({"name": name, "path": str(path)})
            for start in range(0, count, hop):
                progress("separate", start / count, device)
                length = min(segment, count - start)
                pcm = read_pcm(source, start, length)
                try:
                    separated = predict(net, pcm, device)
                except RuntimeError:
                    if device != "cuda" or args.device != "auto":
                        raise
                    device = "cpu"
                    net.cpu()
                    torch.cuda.empty_cache()
                    separated = predict(net, pcm, device)
                check_memory(args.ram_mb)
                if tail is not None:
                    separated[..., :overlap] *= ramp
                    separated[..., :overlap] += tail * (1 - ramp)
                last = start + length == count
                write_count = length if last else hop
                if not last:
                    tail = separated[..., hop:].clone()
                for output, samples in zip(outputs, separated):
                    stereo = samples[:, :write_count].t().clamp(-1, 1)
                    output.writeframesraw(
                        (stereo * 32767).round().short().numpy().tobytes()
                    )
                if last:
                    break
            progress("separate", 1, device)
            progress("write", 0, device)
        progress("write", 1, device)
        return {"device": device, "stems": stems}


def self_test():
    """Smoke test the frozen dependencies without any model or network access."""
    import torch
    import julius
    import psutil
    from demucs.htdemucs import HTDemucs
    from demucs.states import load_model

    if not callable(load_model) or not issubclass(HTDemucs, torch.nn.Module):
        raise ImportError("Недоступен модуль Demucs.")
    samples = julius.resample_frac(torch.ones(2, 480), 48000, RATE)
    if samples.shape != (2, 441) or not psutil.Process().memory_info().rss:
        raise RuntimeError("Ошибка проверки модуля разделения.")
    return {"torch": torch.__version__, "device": choose_device("auto", 4096)}
