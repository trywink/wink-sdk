#!/bin/bash
# Test the archive as a SwiftPM dependency without downloading an unpublished release.
set -euo pipefail
zip=$1
manifest=$2
root=$(cd "$(dirname "$0")/../../.." && pwd -P)
tmp=$(mktemp -d)
device=
cleanup() {
    if [[ -n "$device" ]]; then
        xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
        xcrun simctl delete "$device"
    fi
    rm -rf "$tmp"
}
trap cleanup EXIT
cd "$tmp"
mkdir -p sdk/scripts/release sdk/ios/Sources
cp -R "$root/scripts/release/apple" sdk/scripts/release/
cp -R "$root"/ios/Sources/Wink{Sealed,Protocol} sdk/ios/Sources/
cp "$zip" sdk/WinkRuntime.xcframework.zip
sed -E 's@url: "https://github.com/trywink/wink-sdk/releases/download/[^"]+", checksum: "[^"]+"@path: "WinkRuntime.xcframework.zip"@' "$manifest" >sdk/Package.swift
grep -q 'path: "WinkRuntime.xcframework.zip"' sdk/Package.swift
# Each platform's framework declares what Wink uses, as the source package does.
/usr/bin/unzip -q "$zip" -d archive
archive=archive/WinkRuntime.xcframework
for resources in "$archive"/ios-arm64{,-simulator}/WinkRuntime.framework "$archive"/ios-arm64_x86_64-maccatalyst/WinkRuntime.framework/Resources; do
    cmp "$root/ios/Sources/Wink/PrivacyInfo.xcprivacy" "$resources/PrivacyInfo.xcprivacy"
done
rm -rf archive
cp "$root/scripts/release/apple/Smoke/"* .
xcodegen generate
build() {
    local configuration=$1 destination=$2
    if ! xcodebuild -project Smoke.xcodeproj -scheme Smoke -configuration "$configuration" \
        -destination "$destination" -derivedDataPath "$PWD/dd" -jobs 3 \
        "${@:3}" build >xcode.log 2>&1; then
        cat xcode.log >&2
        exit 1
    fi
}
build Release 'generic/platform=iOS' ARCHS=arm64 CODE_SIGNING_ALLOWED=NO
build Debug 'generic/platform=iOS' ARCHS=arm64 CODE_SIGNING_ALLOWED=NO
build Debug 'generic/platform=iOS Simulator' ARCHS=arm64 CODE_SIGNING_ALLOWED=NO
# Signed to run on this Mac, as Wink needs, and for both processors.
build Release 'generic/platform=macOS,variant=Mac Catalyst' CODE_SIGN_IDENTITY=-
build Debug 'generic/platform=macOS,variant=Mac Catalyst' CODE_SIGN_IDENTITY=-
# Newer Xcodes may install specialized runtimes that support only one
# device. Select a matching phone from the runtime instead of hardcoding one.
pair=$(xcrun simctl list runtimes -j | python3 -c '
import json, sys
sdk = tuple(map(int, sys.argv[1].split(".")[:2]))
phones = []
for r in json.load(sys.stdin)["runtimes"]:
    if not r["isAvailable"] or ".iOS-" not in r["identifier"]:
        continue
    version = tuple(map(int, r["version"].split(".")[:2]))
    if version[0] < 26 or version > sdk or "arm64" not in r.get("supportedArchitectures", ["arm64"]):
        continue
    for d in r["supportedDeviceTypes"]:
        if ".iPhone-" in d["identifier"]:
            phones.append((version[0] == 26, version, r["identifier"], d["identifier"]))
            break
if not phones:
    sys.exit("Install a compatible iOS 26+ simulator runtime to test Wink autostart")
print(*max(phones)[2:])' "$(xcrun --sdk iphonesimulator --show-sdk-version)")
read -r runtime phone <<< "$pair"
device=$(xcrun simctl create "WinkBinarySmoke-$$" "$phone" "$runtime")
xcrun simctl bootstatus "$device" -b
# On a fresh runtime, bootstatus can finish before the install service starts.
app="$PWD/dd/Build/Products/Debug-iphonesimulator/Smoke.app"
for attempt in {1..5}; do
    if xcrun simctl install "$device" "$app"; then break; fi
    if [[ $attempt == 5 ]]; then exit 1; fi
    sleep 3
done
xcrun simctl launch "$device" dev.trywink.BinarySmoke
data=$(xcrun simctl get_app_container "$device" dev.trywink.BinarySmoke data)
for _ in {1..45}; do
    if [[ -f "$data/Documents/smoke.log" ]] && grep -qx PASS "$data/Documents/smoke.log"; then
        echo "SwiftPM client passed: device API, simulator autostart, font and localization."
        exit 0
    fi
    sleep 1
done
echo "The SwiftPM client did not start Wink and load its resources." >&2
exit 1
