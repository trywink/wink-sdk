#!/bin/bash
# Only read artifacts from the private workflow for this SDK commit and version.
set -euo pipefail
version=${1:?version}
dist=${2:?asset directory}
[[ "$GITHUB_REPOSITORY" == trywink/wink-sdk && "$GITHUB_REF" == "refs/tags/build/$version" ]] || exit 1
[[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ && "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]] || exit 1
: "${GH_TOKEN:?Set WINK_INSTALLER_TOKEN with Actions read access to the build repository}"
api() { gh api -H 'X-GitHub-Api-Version: 2026-03-10' "$@"; }
actions=repos/trywink/wink-local/actions
workflow=mac-installer.yml
name=wink-mac-$version-$GITHUB_SHA
title="Wink $version for $GITHUB_SHA"
echo "Waiting for the private Mac build for $version"
for ((attempt=0; attempt<330; attempt++)); do
    run=$(api "$actions/workflows/$workflow/runs?branch=main&event=workflow_dispatch&per_page=100" |
        jq -r --arg title "$title" '[.workflow_runs[] | select(.display_title == $title)] | max_by(.id) | .id // empty')
    if [[ -z "$run" ]]; then sleep 20; continue; fi
    [[ "$run" =~ ^[1-9][0-9]*$ ]] || exit 1
    endpoint="$actions/runs/$run"
    result=$(api "$endpoint")
    if [[ $(jq -er .status <<< "$result") == completed ]]; then break; fi
    sleep 20
done
[[ -n "${run:-}" && -n "${result:-}" ]] || { echo "::error::Private installer not found"; exit 1; }
host=$(jq -er --arg path ".github/workflows/$workflow" --arg id "$run" --arg title "$title" '
    select((.id|tostring) == $id and .display_title == $title and .event == "workflow_dispatch" and .path == $path and .head_branch == "main"
        and .status == "completed" and .conclusion == "success") | .head_sha' <<< "$result") || {
    echo "::error::Mac installer failed, was cancelled or timed out. Check the private workflow."
    exit 1
}
[[ "$host" =~ ^[0-9a-f]{40}$ ]] || exit 1
artifact=$(api "$endpoint/artifacts" | jq -ec --arg name "$name" --arg host "$host" --arg id "$run" '
    [.artifacts[] | select(.name == $name and (.expired | not) and (.workflow_run.id|tostring) == $id
        and .workflow_run.head_sha == $host)] | select(length == 1) | .[0]')
id=$(jq -er .id <<< "$artifact")
digest=$(jq -er .digest <<< "$artifact")
[[ "$id" =~ ^[1-9][0-9]*$ && "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
api "$actions/artifacts/$id/zip" > "$work/package.zip"
echo "${digest#sha256:}  $work/package.zip" | shasum -a 256 -c -
mkdir -p "$dist"
python3 -IB - "$work/package.zip" "$dist" <<'PY'
from pathlib import Path
import shutil
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as bundle:
    if sorted(bundle.namelist()) != ["Wink-FFmpeg-source.tar.gz", "Wink.dmg"]:
        raise SystemExit("Expected only the installer and the FFmpeg source")
    for item in bundle.infolist():
        if not 0 < item.file_size <= 1024**3:
            raise SystemExit("Unexpected installer artifact size")
        with bundle.open(item) as source, (Path(sys.argv[2]) / item.filename).open("xb") as target:
            shutil.copyfileobj(source, target)
PY
echo "host=$host" >> "$GITHUB_OUTPUT"
