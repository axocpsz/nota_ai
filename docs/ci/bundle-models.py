"""Bundle only the three installers verified against models-1/SHA256SUMS.txt."""
from hashlib import sha256
from pathlib import Path
from sys import argv
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

folder = Path(argv[1])
expected = {f"Nota-{name}-Setup-x64.exe" for name in ("Piano-CRNN", "Demucs-4", "Demucs-6")}
manifest = (folder / "SHA256SUMS.txt").read_bytes()
checks = {name: digest.lower() for digest, name in
          (line.split() for line in manifest.decode("ascii").splitlines())}
if checks.keys() != expected:
    raise ValueError("Unexpected installer manifest")
entries = {"SHA256SUMS.txt": manifest,
           "README.txt": (Path(__file__).parents[2] / "installer/README.md").read_bytes()}
for name in sorted(expected):
    data = (folder / name).read_bytes()
    if not data.startswith(b"MZ") or sha256(data).hexdigest() != checks[name]:
        raise ValueError("Invalid installer: " + name)
    entries[name] = data
archive = folder / "Nota-Model-Installers-x64.zip"
with ZipFile(archive, "w") as bundle:
    for name, data in entries.items():
        bundle.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
with ZipFile(archive) as bundle:
    if bundle.testzip() or any(bundle.read(k) != v for k, v in entries.items()):
        raise ValueError("Corrupt ZIP")
print(sha256(archive.read_bytes()).hexdigest(), archive.name)
