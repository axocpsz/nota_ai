#!/usr/bin/env bash
# Refresh only the Piano CRNN installer linked by the published 0.1.5 app.
set -euo pipefail
[[ "$GITHUB_REPOSITORY" == axocpsz/nota_ai && "$GITHUB_REF" == refs/heads/main ]]
[[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$RUN_ID" =~ ^[0-9]+$ ]]
api="repos/$GITHUB_REPOSITORY"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sha=$(gh api "$api/actions/runs/$RUN_ID" | jq -er --arg repo "$GITHUB_REPOSITORY" '
    select(.path==".github/workflows/weights.yml" and .event=="pull_request" and
      .head_repository.full_name==$repo and .conclusion=="success") | .head_sha')
git merge-base --is-ancestor "$sha" HEAD
git diff --exit-code "$sha" HEAD -- installer/Weights.cs installer/check-piano.ps1 installer/check-transfer.ps1 assets/branding/setup.ico
gh api "$api/actions/runs/$RUN_ID/artifacts" > "$work/artifacts.json"
download() {
  local record digest id
  record=$(jq -ce --arg name "$1" '.artifacts[] | select(.name==$name and .expired==false)' "$work/artifacts.json")
  digest=$(jq -er .digest <<< "$record")
  id=$(jq -er .id <<< "$record")
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ && "$id" =~ ^[0-9]+$ ]]
  gh api "$api/actions/artifacts/$id/zip" > "$work/$1.zip"
  echo "${digest#sha256:}  $work/$1.zip" | sha256sum --check
}
download Nota-weights
download Piano-installer-screenshot
cat installer/README.md > "$work/notes.md"
printf '\n[Проверенная сборка Piano CRNN](https://github.com/%s/actions/runs/%s) · [Код](https://github.com/%s/commit/%s)\n' \
  "$GITHUB_REPOSITORY" "$RUN_ID" "$GITHUB_REPOSITORY" "$sha" >> "$work/notes.md"
bundle="$PWD/docs/ci/bundle-models.py"
cd "$work"
export GH_REPO="$GITHUB_REPOSITORY"
file=Nota-Piano-CRNN-Setup-x64.exe
unzip Nota-weights.zip "$file" SHA256SUMS.txt
unzip Piano-installer-screenshot.zip piano-installer.png
tr -d '\r' < SHA256SUMS.txt | grep -E '^[a-fA-F0-9]{64}  Nota-Piano-CRNN-Setup-x64\.exe$' | sha256sum --check
# Keep the two already published Demucs binaries byte-for-byte identical.
gh release download models-1 -D previous -p '*.exe' -p SHA256SUMS.txt
(cd previous && tr -d '\r' < SHA256SUMS.txt | sha256sum --check)
cp previous/Nota-Demucs-{4,6}-Setup-x64.exe .
sha256sum Nota-*.exe > SHA256SUMS.txt
archive=Nota-Model-Installers-x64.zip
python3 "$bundle" .
gh release download models-1 -D previous -p "$archive"
if ! gh release upload models-1 "$file" SHA256SUMS.txt "$archive" --clobber; then
  gh release upload models-1 "previous/$file" previous/SHA256SUMS.txt "previous/$archive" --clobber
  exit 1
fi
gh release download models-1 -D verified -p '*.exe' -p SHA256SUMS.txt -p "$archive"
cmp "verified/$archive" "$archive"
cmp verified/SHA256SUMS.txt SHA256SUMS.txt
(cd verified && sha256sum --check SHA256SUMS.txt)
gh release upload models-1 piano-installer.png --clobber
gh release edit models-1 --notes-file notes.md
