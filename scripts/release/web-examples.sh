#!/usr/bin/env bash
# Run against built .tgz files. Requires npm registry access for the frameworks.
set -euo pipefail
version=${1:?version}
dist=$(cd "${2:?asset directory}" && pwd -P)
examples=$(cd "$(dirname "$0")/../../web/examples" && pwd -P)
tmp=$(mktemp -d)
pid=
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
export NEXT_TELEMETRY_DISABLED=1
unset WINK_CLOUD_URL NODE_ENV
for name in vite next-app next-pages; do
  mkdir -p "$tmp/$name/vendor"
  cd "$tmp/$name"
  for file in "$examples/$name"/*; do
    case "${file##*/}" in node_modules|dist|vendor|package-lock.json) continue ;; esac
    cp -R "$file" .
  done
  archive="wink-${name%%-*}-v$version.tgz"
  cp "$dist/$archive" vendor/
  npm install -D --no-audit --no-fund "./vendor/$archive"
  if [[ "$name" == vite ]]; then
    npm test
    npm run build
    continue
  fi
  npm run build
  npm prune --omit=dev --no-audit --no-fund
  [[ ! -e node_modules/@trywink/next ]] || { echo "$name still has the adapter in production" >&2; exit 1; }
  port=$(node -e 'const s=require("node:net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
  node_modules/.bin/next start -H 127.0.0.1 -p "$port" &
  pid=$!
  base="http://127.0.0.1:$port"
  curl -fsS --retry 8 --retry-connrefused --retry-delay 1 "$base/" -o page.html
  if grep -Fq '/api/wink/' page.html; then exit 1; fi
  status=$(curl -sS -o /dev/null -w '%{http_code}' "$base/api/wink/wink.js")
  [[ $status == 404 ]] || { echo "$name answers $status in production" >&2; exit 1; }
  kill "$pid"
  wait "$pid" || true
  pid=
  echo "Verified $name after pruning development dependencies."
done
