#!/usr/bin/env bash
# Publish the packages of a release on npm: the same files, one by one. What is there already is left as it is.
#   npm.sh VERSION FOLDER [--dry-run]
set -euo pipefail
version=${1:?version}
dist=$(cd "${2:?folder of the release}" && pwd -P)
for name in web vite next; do
  package=@trywink/$name
  file=$dist/wink-$name-v$version.tgz
  named=$(tar -xzOf "$file" package/package.json | node -p 'const p = JSON.parse(require("fs").readFileSync(0)); p.name + "@" + p.version')
  [[ $named == "$package@$version" ]] || { echo "$file holds $named" >&2; exit 1; }
  if published=$(npm view "$package@$version" dist.integrity 2>/dev/null) && [[ -n $published ]]; then
    [[ $published == "sha512-$(openssl dgst -sha512 -binary "$file" | openssl base64 -A)" ]] || {
      echo "$package@$version is on npm with other contents" >&2
      exit 1
    }
    echo "$package@$version is on npm already"
    continue
  fi
  npm publish "$file" --access public "${@:3}"
done
