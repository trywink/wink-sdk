#!/usr/bin/env bash
# Build the browser payload once, then package the SDK, its two adapters and the folder for a script tag.
set -euo pipefail
if [[ $# != 2 || ! $1 =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "usage: $0 VERSION OUTPUT_DIR" >&2
  exit 2
fi
version=$1
mkdir -p "$2"
out=$(cd "$2" && pwd -P)
root=$(cd "$(dirname "$0")/../.." && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
tmp=$(cd "$tmp" && pwd -P)
# Keep CI tooling and npm's workspace symlinks out of the installation test.
mkdir -p "$tmp/build/packages" "$tmp/assets" "$tmp/app"
cp "$root/web/"package*.json "$tmp/build/"
for name in web vite next; do
  mkdir -p "$tmp/build/packages/$name"
  cp "$root/web/packages/$name/package.json" "$tmp/build/packages/$name/"
done
cd "$tmp/build"
npm ci --include=dev --no-audit --no-fund
cd "$root/web/packages/web"
cp -R build.mjs build-worker.mjs pack-worker.mjs sealed src transport "$tmp/build/packages/web/"
# What it says of itself to Wink Cloud is the release's version.
sed "s|client=web/[0-9.]*|client=web/$version|" transport/relay.mjs > "$tmp/build/packages/web/transport/relay.mjs"
grep -Fq "?client=web/$version\"" "$tmp/build/packages/web/transport/relay.mjs"
cd "$tmp/build"
npm run build --workspace @trywink/web
node "$root/scripts/release/web-pack.mjs" "$version" "$tmp"
for name in web vite next; do
  (cd "$tmp/$name" && npm pack --ignore-scripts --silent --pack-destination "$tmp/assets")
  mv "$tmp/assets/trywink-$name-$version.tgz" "$tmp/assets/wink-$name-v$version.tgz"
done
(cd "$tmp/script" && zip -qrX "$tmp/assets/wink-script-v$version.zip" wink)
cd "$tmp/app"
echo '{"private":true,"type":"module"}' > package.json
npm install --ignore-scripts --offline --no-audit --no-fund "$tmp/assets/"*.tgz
cp "$root/scripts/release/web-smoke.mjs" .
node web-smoke.mjs "$version"
cp "$tmp/assets/"* "$out/"
