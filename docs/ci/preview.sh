#!/usr/bin/env bash
# Reuse tested Windows artifacts. Only tagged commits of this private repository qualify.
set -euo pipefail
repo="repos/$GITHUB_REPOSITORY"
[[ "$GITHUB_REF_NAME" =~ ^preview-[0-9]+\.[0-9]+\.[0-9]+([.-][0-9]+)?$ ]]
[[ "$(gh api "$repo" --jq .private)" == true ]]
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gh api "$repo/actions/runs?head_sha=$GITHUB_SHA&event=pull_request" > "$work/runs.json"
checked_run() {
  jq -er --arg path ".github/workflows/$1.yml" --arg sha "$GITHUB_SHA" --arg repo "$GITHUB_REPOSITORY" '
    [.workflow_runs[] | select(.path==$path and .event=="pull_request" and
      .head_repository.full_name==$repo and .head_sha==$sha)] |
    max_by(.id) | select(.conclusion=="success") | .id' "$work/runs.json"
}
download() {
  local record digest id
  record=$(gh api "$repo/actions/runs/$1/artifacts" |
    jq -ce --arg name "$2" '.artifacts[] | select(.name==$name and .expired==false)')
  digest=$(jq -er .digest <<< "$record")
  id=$(jq -er .id <<< "$record")
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$id" =~ ^[0-9]+$ ]]
  gh api "$repo/actions/artifacts/$id/zip" > "$work/$2.zip"
  echo "${digest#sha256:}  $work/$2.zip" | sha256sum --check
}
checked_run checks
windows=$(checked_run windows)
engine=$(checked_run engine)
download "$windows" Nota-Windows-x64
download "$engine" Nota-Engine-cpu-x64
python3 engine/tests/check_artifact.py "$work/Nota-Engine-cpu-x64.zip"
cd "$work"
unzip -j Nota-Windows-x64.zip Nota-Setup-x64.exe Nota-Portable-x64.zip SHA256SUMS.txt
unzip -t Nota-Portable-x64.zip nota.exe
tr -d '\r' < SHA256SUMS.txt > builds.txt
for asset in Nota-Setup-x64.exe Nota-Portable-x64.zip; do
  grep -E "^[a-fA-F0-9]{64}  ${asset//./\\.}$" builds.txt | sha256sum --check
done
sha256sum Nota-Setup-x64.exe Nota-Portable-x64.zip Nota-Engine-cpu-x64.zip > SHA256SUMS.txt
cat > notes.md <<END
[Инструкция по использованию Nota](https://github.com/$GITHUB_REPOSITORY/blob/$GITHUB_SHA/docs/USER_GUIDE.md) · [Как настроить распознавание](https://github.com/$GITHUB_REPOSITORY/blob/$GITHUB_SHA/docs/USER_GUIDE.md#параметры-сигнала)

Предварительная версия для Windows 11 x64. Установщик включает WebView2, а переносной версии нужен установленный WebView2. Файлы пока без цифровой подписи.

Для распознавания нот достаточно приложения. Отдельный модуль CPU распакуйте рядом с nota.exe. Веса Demucs в комплект не входят и предназначены только для научных целей. [Установка и ограничения](https://github.com/$GITHUB_REPOSITORY/blob/$GITHUB_SHA/docs/models/DEMUCS.md).

[Сборка приложения](https://github.com/$GITHUB_REPOSITORY/actions/runs/$windows) · [Сборка модуля](https://github.com/$GITHUB_REPOSITORY/actions/runs/$engine)
END
gh release create "$GITHUB_REF_NAME" --repo "$GITHUB_REPOSITORY" --verify-tag --prerelease \
  --title "Nota ${GITHUB_REF_NAME#preview-} · Windows x64" --notes-file notes.md \
  Nota-Setup-x64.exe Nota-Portable-x64.zip Nota-Engine-cpu-x64.zip SHA256SUMS.txt
