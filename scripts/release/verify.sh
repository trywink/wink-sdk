#!/bin/bash
# Check the actual downloaded assets before passing them to a write-enabled job.
set -euo pipefail
version=${1:?version}
candidate=${2:?candidate directory}
[[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || { echo "Not a version: $version" >&2; exit 1; }
dist="$candidate/dist"
manifest="$candidate/apple-package/Package.swift"
zip="$dist/wink-spm-v$version.zip"
android_version=$(python3 -IB android/package-maven.py --version)
if [[ ${GITHUB_REF:-} == refs/tags/build/* ]]; then
  [[ "$android_version" == "$version" ]] || { echo "Android Maven version must match the release tag" >&2; exit 1; }
fi
python3 -IB scripts/parity/aar.py --release "$dist/wink-android-v$android_version.zip" "$android_version"
python3 -IB scripts/release/engines.py verify "$version" "$dist"
assets=(wink-unity-v$version.tgz wink-unity-webgl-v$version.tgz wink-unreal-v$version.zip wink-android-v$android_version.zip wink-spm-v$version.zip "wink-web-v$version.tgz" "wink-vite-v$version.tgz" "wink-next-v$version.tgz" "wink-script-v$version.zip")
if [[ ${GITHUB_REF:-} == refs/tags/build/* ]]; then
  assets+=(wink-installer.dmg wink-ffmpeg-source-v$version.tar.gz)
  bash scripts/release/verify-installer.sh "$version" "$dist"
fi
(
  cd "$dist"
  diff -u <(printf '%s\n' "${assets[@]}" | LC_ALL=C sort) <(ls -1A | LC_ALL=C sort)
  for asset in "${assets[@]}"; do
    [[ -s "$asset" && ! -L "$asset" ]] || { echo "$asset is empty, or a link" >&2; exit 1; }
    case "$asset" in
      *.zip) unzip -tq "$asset" ;;
      *.tgz) tar -tzf "$asset" >/dev/null ;;
    esac
  done
  shasum -a 256 "${assets[@]}" > SHA256SUMS
  shasum -a 256 -c SHA256SUMS
)
checksum=$(swift package compute-checksum "$zip")
sed -e "s/@VERSION@/$version/g" -e "s/@CHECKSUM@/$checksum/g" scripts/release/apple/Package.swift.in | cmp - "$manifest"
# Evaluate the release manifest in isolation, leaving the source checkout intact.
project=$(mktemp -d)
cp "$manifest" "$project/Package.swift"
swift package --package-path "$project" dump-package > "$project/package.json"
python3 - "$project/package.json" "$version" "$checksum" <<'PY'
import json, sys
path, version, checksum = sys.argv[1:]
with open(path) as f:
    pkg = json.load(f)
runtime, = [t for t in pkg['targets'] if t['type'] == 'binary' and t['name'] == 'WinkRuntime']
if runtime['checksum'] != checksum or runtime['url'] != f'https://github.com/trywink/wink-sdk/releases/download/{version}/wink-spm-v{version}.zip':
    raise SystemExit('Incorrect SwiftPM release URL or checksum')
if not any(p['name'] == 'Wink' for p in pkg['products']):
    raise SystemExit('Missing Wink product')
PY
