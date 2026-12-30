#!/bin/bash
# Check the actual downloaded image, including the signed provenance inside the app.
set -euo pipefail
version=${1:?version}
dist=${2:?asset directory}
[[ "$GITHUB_REF" == "refs/tags/build/$version" && "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ && "$WINK_HOST_SHA" =~ ^[0-9a-f]{40}$ ]] || exit 1
dmg="$dist/Wink.dmg"
source="$dist/Wink-FFmpeg-source.tar.gz"
[[ -s $dmg && ! -L $dmg && -s $source && ! -L $source ]] || exit 1
requirement='anchor apple generic and certificate leaf[subject.OU] = "PKCNK63FZQ"'
requirement+=' and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
hdiutil verify -quiet "$dmg"
codesign --verify --strict -R="$requirement" "$dmg"
xcrun stapler validate -q "$dmg"
spctl --assess --type open --context context:primary-signature "$dmg"
work=$(mktemp -d)
mkdir "$work/mount"
trap 'hdiutil detach -quiet "$work/mount" && rmdir "$work/mount" && rmdir "$work"' EXIT
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$work/mount" "$dmg"
app="$work/mount/Wink.app"
[[ -d $app && ! -L $app && $(readlink "$work/mount/Applications") == /Applications ]] || exit 1
codesign --verify --deep --strict -R="$requirement and identifier \"dev.trywink.mac\"" "$app"
xcrun stapler validate -q "$app"
spctl --assess --type execute "$app"
for code in MacOS/WinkMenu Helpers/wink Helpers/ffmpeg; do
    file="$app/Contents/$code"
    [[ -x $file && -f $file && ! -L $file ]] || exit 1
    codesign --verify --strict -R="$requirement" "$file"
    for arch in arm64 x86_64; do lipo "$file" -verify_arch "$arch"; done
done
value() { plutil -extract "$1" raw -o - "$app/Contents/Info.plist"; }
[[ "$(value CFBundleShortVersionString)" == "$version" ]] || exit 1
[[ "$(value WinkSDKCommit)" == "$GITHUB_SHA" && "$(value WinkHostCommit)" == "$WINK_HOST_SHA" ]] || exit 1
[[ "$(value WinkFFmpegSourceSHA256)" == "$(shasum -a 256 "$source" | cut -d' ' -f1)" ]] || exit 1
[[ "$(tar -tzf "$source" | grep -Ec '^ffmpeg-[0-9.]+\.tar\.xz$')" == 1 ]] || exit 1
tar -tzf "$source" | grep -x mac-ffmpeg.sh >/dev/null
catalog="$app/Contents/Resources/PluginCatalog"
[[ -s "$catalog/.claude-plugin/marketplace.json" && -s "$app/Contents/Resources/FFmpeg-LICENSE" ]] || exit 1
plugin="$catalog/plugins/wink"
[[ "$app/Contents/Helpers/wink-plugin" -ef "$plugin" ]] || exit 1
for agent in claude codex; do
    [[ "$(plutil -extract version raw -o - "$plugin/.$agent-plugin/plugin.json")" == "$version" ]] || exit 1
done
for skill in wink install-apple-app task; do [[ -s "$plugin/skills/$skill/SKILL.md" ]] || exit 1; done
