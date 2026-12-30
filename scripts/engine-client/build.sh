#!/bin/bash
# Produce a development-only game plug-in from the same transport as the iOS app.
# The build helper writes only to a newly created directory. Never package the loopback fixture.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
case "${1:-}" in
  client) config=release ;;
  loopback-test) config=debug ;;
  *) echo "Use build.sh client|loopback-test NEW_DIRECTORY" >&2; exit 2 ;;
esac
test "$#" = 2 && test -n "$2"
mkdir "$2"
out=$(cd "$2" && pwd)
mkdir "$out/Sources"
cp -f "$here/Package.template" "$out/Package.swift"
for name in Wink WinkProtocol WinkSealed; do cp -R "$root/ios/Sources/$name" "$out/Sources/"; done
cp -f "$here/WinkClient.h" "$here/WinkVideo.h" "$here/WinkVoice.h" "$out/"
cd "$out"
flags=()
if [[ $config = debug ]]; then
    cat "$here/Loopback.swift.inc" >> Sources/Wink/Pairing/PairingExchange.swift
    flags=(-Xswiftc -DWINK_ENGINE_LAB)
fi
swift build -j 4 -c "$config" --product WinkClient "${flags[@]+"${flags[@]}"}"
bin=$(swift build -j 4 -c "$config" --show-bin-path)
cp -f "$bin/libWinkClient.dylib" .
nm -gU libWinkClient.dylib | awk '/ T _wink_(client|video|voice)_/ {print $NF}' | sort > exported.txt
cp -f "$here/exports.txt" expected.txt
if [[ $config = debug ]]; then
    echo _wink_voice_lab_source >> expected.txt
    sort -o expected.txt expected.txt
fi
diff -u expected.txt exported.txt
bash "$here/check-abi.sh" "$1"
shasum -a 256 libWinkClient.dylib WinkClient.h WinkVideo.h WinkVoice.h
