#!/usr/bin/env bash
# Only release verified PR artifacts. Public releases require explicit manual dispatch.
set -euo pipefail
repo="repos/$GITHUB_REPOSITORY"
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
tag="$GITHUB_REF_NAME"
sha="$GITHUB_SHA"
private=$(gh api "$repo" --jq .private)
if [[ "$private" == false ]]; then
  [[ "$GITHUB_REPOSITORY" == axocpsz/nota_ai && "$GITHUB_EVENT_NAME" == workflow_dispatch ]]
  [[ "$GITHUB_REF" == refs/heads/main ]]
  tag="${PUBLIC_TAG:-}"
  [[ "$tag" == preview-0.1.2 || "$tag" == preview-0.1.3 || "$tag" == preview-0.1.4 || "$tag" == preview-0.1.5 || "$tag" == preview-0.1.6 || "$tag" == preview-0.1.7 ]]
  sha=$(git rev-parse --verify "refs/tags/$tag^{commit}")
  git merge-base --is-ancestor "$sha" HEAD
  [[ "$(git show "$sha:package.json" | jq -r .version)" == "${tag#preview-}" ]]
else
  [[ "$private" == true && "$GITHUB_REF" == refs/tags/preview-* ]]
fi
[[ "$tag" =~ ^preview-[0-9]+\.[0-9]+\.[0-9]+([.-][0-9]+)?$ ]]
[[ "$(gh api "$repo/git/ref/tags/$tag" --jq .object.sha)" == "$sha" ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gh api "$repo/actions/runs?head_sha=$sha&event=pull_request" > "$work/runs.json"
checked_run() {
  jq -er --arg path ".github/workflows/$1.yml" --arg sha "$sha" --arg repo "$GITHUB_REPOSITORY" '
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
guide_sha="$sha"
: > notes.md
if [[ "$tag" == preview-0.1.5 ]]; then
  guide_sha="$GITHUB_SHA"
  cat >> notes.md <<END
**Новое в 0.1.5** — падающие ноты с подсветкой клавиш и выбор модели для фортепиано.

Basic Pitch уже встроена. Чтобы включить Piano CRNN, выберите папку в **Настройки → Диски → Дополнительные модели** и укажите её же в [загрузчике весов Piano CRNN](https://github.com/$GITHUB_REPOSITORY/releases/download/models-1/Nota-Piano-CRNN-Setup-x64.exe). В режимах **Авто** и **Фортепиано** переключайтесь между моделями в поле **Модель нот**.

END
elif [[ "$tag" == preview-0.1.6 ]]; then
  cat >> notes.md <<END
**Новое в 0.1.6**

- В синтезе и экспорте WAV и FLAC звучат 185 записей рояля Yamaha C5, гитар, баса и ударных. Звуки входят в приложение.
- На главном экране больше места для недавних проектов. Кассета с нотами открывается по кругу. При анализе ноты движутся в трёх строках.
- Статус сохранения теперь под названием проекта. Нижняя строка убрана.

[Источники звуков и лицензии](https://github.com/$GITHUB_REPOSITORY/blob/$sha/assets/instruments/CREDITS.md) · [Установщики дополнительных моделей](https://github.com/$GITHUB_REPOSITORY/releases/tag/models-1)

Drum samples provided by DrumGizmo.org.

END
elif [[ "$tag" == preview-0.1.7 ]]; then
  cat >> notes.md <<END
**Новое в 0.1.7**

- Вокал, скрипка и синтезатор получили 58 дополнительных звуков с плавными петлями для длинных нот. Во всех десяти тембрах работают локальные банки.
- Главный экран открывает файлы через папку со светодиодами. Обновлены подсветка значков и анимации загрузки проекта.
- Анализ теперь занимает всё окно. Ряды нот движутся в обе стороны.

[Установщики моделей и условия использования](https://github.com/$GITHUB_REPOSITORY/releases/tag/models-1) · [Источники звуков](https://github.com/$GITHUB_REPOSITORY/blob/$sha/assets/instruments/CREDITS.md)

Drum samples provided by DrumGizmo.org.

END
fi
cat >> notes.md <<END
[Инструкция по использованию Nota](https://github.com/$GITHUB_REPOSITORY/blob/$guide_sha/docs/USER_GUIDE.md) · [Как настроить распознавание](https://github.com/$GITHUB_REPOSITORY/blob/$guide_sha/docs/USER_GUIDE.md#параметры-сигнала)

[Что изменилось в этой версии](https://github.com/$GITHUB_REPOSITORY/blob/$guide_sha/CHANGELOG.md)

Предварительная версия для Windows 11 x64. Установщик включает WebView2, а переносной версии нужен установленный WebView2. Файлы пока без цифровой подписи.

Для распознавания нот достаточно приложения. Отдельный модуль CPU распакуйте рядом с nota.exe. Веса Demucs в комплект не входят и предназначены только для научных целей. [Установка и ограничения](https://github.com/$GITHUB_REPOSITORY/blob/$guide_sha/docs/models/DEMUCS.md).

[Сборка приложения](https://github.com/$GITHUB_REPOSITORY/actions/runs/$windows) · [Сборка модуля](https://github.com/$GITHUB_REPOSITORY/actions/runs/$engine)
END
gh release create "$tag" --repo "$GITHUB_REPOSITORY" --verify-tag --prerelease \
  --title "Nota ${tag#preview-} · Windows x64" --notes-file notes.md \
  Nota-Setup-x64.exe Nota-Portable-x64.zip Nota-Engine-cpu-x64.zip SHA256SUMS.txt
