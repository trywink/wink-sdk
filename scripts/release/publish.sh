#!/bin/bash
# Called only by the tag workflow after all builds and manifest checks.
set -euo pipefail
version=${1:?version}
dist=${2:?asset directory}
source "$(dirname "$0")/source.sh"
approved=$(release_source "$version")
[[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || exit 1
# Fail before creating a tag or draft even when invoked outside the verification job.
for file in wink-unity-v$version.tgz wink-unity-webgl-v$version.tgz wink-unreal-v$version.zip wink-android-v$version.zip wink-installer.dmg wink-ffmpeg-source-v$version.tar.gz; do
    [[ -s "$dist/$file" && ! -L "$dist/$file" ]] || exit 1
    digest=$(shasum -a 256 "$dist/$file" | cut -d' ' -f1)
    grep -Fx "$digest  $file" "$dist/SHA256SUMS" >/dev/null
done
source_commit=$(git rev-parse HEAD)
[[ "$source_commit" == "$approved" ]] || exit 1
main=$(git ls-remote --exit-code origin refs/heads/main)
[[ "$main" == "$GITHUB_SHA"$'\trefs/heads/main' ]] || {
    echo "The checkout that authorized the release must still be current." >&2
    exit 1
}
refs=$(git ls-remote origin "refs/tags/$version" "refs/tags/build/$version" "refs/tags/build/$version^{}")
if grep -Fq $'\t'"refs/tags/$version" <<< "$refs"; then
    echo "Tag $version already exists" >&2
    exit 1
fi
grep -Fq "$source_commit"$'\t'"refs/tags/build/$version" <<< "$refs"
(cd "$dist" && shasum -a 256 -c SHA256SUMS)
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add -- Package.swift
git commit --only -m "Pin Wink SDK $version to its prebuilt iOS binary" -- Package.swift
[[ "$(git diff --name-only "$source_commit" HEAD)" == Package.swift ]] || exit 1
notes="[Download wink-installer.dmg](https://github.com/$GITHUB_REPOSITORY/releases/download/$version/wink-installer.dmg) for Mac (Apple silicon and Intel), corresponding FFmpeg source, Unity, Unity WebGL, Unreal Engine, Android Maven, prebuilt SwiftPM, Web, Vite and Next.js packages, and the folder for a script tag. [Installation guide](https://github.com/$GITHUB_REPOSITORY/blob/$version/docs/INSTALLATION.md). Source: $source_commit."
if [[ "${WINK_PARITY_OPTIONAL:-}" == true ]]; then
    notes+=$'\n\n**Test coverage** — The full 4,672-case device parity matrix was deferred for this release. Physical iPhone video capture remains unverified.'
fi
# Upload to an unpublished draft first. Never move a tag or update an existing release.
endpoint="repos/$GITHUB_REPOSITORY/releases"
matching_releases() {
    gh api --paginate "$endpoint?per_page=100" |
        jq -sc --arg tag "$version" '[.[][] | select(.tag_name == $tag)]'
}
[[ "$(matching_releases)" == '[]' ]] || {
    echo "A release or draft already exists for $version. Inspect it before retrying." >&2
    exit 1
}
gh release create "$version" --draft --target "$source_commit" --title "Wink SDK $version" --notes "$notes" "$dist"/*
draft=$(matching_releases)
id=$(jq -er --arg source "$source_commit" '
    select(length == 1) | .[0] | select(.draft and .target_commitish == $source) | .id' <<< "$draft")
(cd "$dist" && shasum -a 256 ./* | sed 's|  ./|  |' | LC_ALL=C sort) > "$RUNNER_TEMP/expected"
jq -er '.[0].assets[] | select(.state == "uploaded") | (.digest | sub("^sha256:"; "")) + "  " + .name' \
    <<< "$draft" | LC_ALL=C sort > "$RUNNER_TEMP/uploaded"
diff -u "$RUNNER_TEMP/expected" "$RUNNER_TEMP/uploaded"
git push origin "HEAD:refs/tags/$version"
final=$(git rev-parse HEAD)
[[ "$(git ls-remote origin "refs/tags/$version")" == "$final"$'\t'"refs/tags/$version" ]] || exit 1
gh api --method PATCH "$endpoint/$id" -f target_commitish="$final" -F draft=false --silent
