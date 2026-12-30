#!/bin/bash
set -euo pipefail

[[ $# -eq 2 && $1 =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || { echo "usage: $0 VERSION OUTPUT_DIR" >&2; exit 64; }
version=$1
mkdir -p "$2"
assets=$(cd "$2" && pwd)
cd "$(dirname "$0")/../.."
templates="$PWD/scripts/release/apple"
stage="$(dirname "$assets")/apple-package"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$stage" "$work/src"

# SwiftPM verifies the pinned Transfer release, including the native archive.
deps="$work/.build"
cp Package.swift "$work/"
swift package --package-path "$work" resolve
transfer="$deps/checkouts/wink-transfer"
native="$deps/artifacts/wink-transfer/CWinkTransfer/CWinkTransfer.xcframework"
bindings="$transfer/bindings/swift/Sources"

# A single runtime module keeps the protocol types used by the public API.
# Internalize the sealing implementation; it is not part of the overlay API.
cp ios/Sources/WinkProtocol/*.swift "$work/src/"
for file in ios/Sources/WinkSealed/*.swift; do
    sed -E '/^import WinkProtocol$/d; s/^([[:space:]]*)public /\1internal /' "$file" > "$work/src/Sealed${file##*/}"
done
# What it says of itself to Wink Cloud is the release's version.
while IFS= read -r file; do
    copy="$work/src/${file##*/}"
    [[ ! -e $copy ]] || { echo "Two files are called ${file##*/}" >&2; exit 1; }
    sed -E -e '/^import (WinkProtocol|WinkSealed)$/d; s/^import WinkTransfer$/@_implementationOnly import WinkTransfer/' \
        -e "s|client=ios/[0-9.]+|client=ios/$version|" "$file" > "$copy"
done < <(find ios/Sources/Wink -name '*.swift')
grep -Fq "?client=ios/$version\"" "$work/src/RelayDevice.swift"
cp "$templates/Resources.swift" "$templates/Debug.swift" "$work/src/"
# Keep Rust and the Swift Transfer bridge private to the framework.
printf '%s\n' '_$s*11WinkRuntime*' '_wink_autostart' '_wink_debug_start' > "$work/exports"
flags_extra=()
if xcrun swiftc -help-hidden | grep '^  -disable-module-selectors-in-module-interface' >/dev/null; then
    flags_extra+=(-Xfrontend -disable-module-selectors-in-module-interface)
fi
# Builds the framework for one platform and one architecture, and leaves its executable and its module beside each other.
#   compile SDK TARGET TRIPLE NATIVE DIR [flags]
compile() {
    local sdk=$1 target=$2 triple=$3 library="$native/$4" dir=$5
    shift 5
    mkdir -p "$dir/module"
    local flags=(-sdk "$(xcrun --sdk "$sdk" --show-sdk-path)" -target "$target" -parse-as-library -Osize -whole-module-optimization -package-name WinkBinary -I "$dir" -I "$library/Headers" "$@")
    for mod in WinkTransferBridge WinkTransfer; do
        echo "Building $triple $mod"
        xcrun --sdk "$sdk" swiftc "${flags[@]}" -swift-version 5 -module-name "$mod" -emit-module -emit-module-path "$dir/$mod.swiftmodule" \
            -emit-object "$bindings/$mod/"*.swift -o "$dir/$mod.o"
    done
    echo "Building $triple WinkRuntime"
    xcrun --sdk "$sdk" swiftc "${flags[@]}" -swift-version 6 ${flags_extra[@]+"${flags_extra[@]}"} -module-name WinkRuntime -enable-library-evolution \
        -emit-module -emit-module-path "$dir/WinkRuntime.swiftmodule" \
        -emit-module-interface-path "$dir/module/$triple.swiftinterface" \
        -emit-library -Xlinker -install_name -Xlinker "$install_name" \
        -Xlinker -exported_symbols_list -Xlinker "$work/exports" -Xlinker -x \
        -Xlinker -dead_strip -lz "$work/src/"*.swift "$dir/"*.o "$library/libwink_transfer.a" -o "$dir/WinkRuntime"
    rm -f "$dir/module/"*.private.swiftinterface "$dir/module/"*.package.swiftinterface
}

# Writes what goes beside the executable, in the folder where the platform looks for it.
#   resources DIR PLATFORM MINIMUM_KEY MINIMUM
resources() {
    cp -R ios/Sources/Wink/Fonts "$1/"
    cp ios/Sources/Wink/PrivacyInfo.xcprivacy "$1/"
    cp LICENSE.md THIRD-PARTY-NOTICES.md "$1/"
    cp "$transfer/LICENSE" "$1/Transfer-LICENSE"
    cp "$transfer/THIRD_PARTY_NOTICES.md" "$1/Transfer-NOTICES.md"
    xcrun xcstringstool compile --output-directory "$1" ios/Sources/Wink/Localizable.xcstrings
    cat > "$1/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>WinkRuntime</string>
<key>CFBundleIdentifier</key><string>dev.trywink.WinkRuntime</string>
<key>CFBundleName</key><string>WinkRuntime</string>
<key>CFBundlePackageType</key><string>FMWK</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleSupportedPlatforms</key><array><string>$2</string></array>
<key>$3</key><string>$4</string>
</dict></plist>
EOF
}

frameworks=()
install_name=@rpath/WinkRuntime.framework/WinkRuntime
for sdk in iphonesimulator iphoneos; do
    if [[ $sdk == iphoneos ]]; then suffix= supported=iPhoneOS; else suffix=-simulator supported=iPhoneSimulator; fi
    dir="$work/$sdk"
    fw="$dir/WinkRuntime.framework"
    compile "$sdk" "arm64-apple-ios17.0$suffix" "arm64-apple-ios$suffix" "ios-arm64$suffix" "$dir"
    mkdir -p "$fw/Modules"
    mv "$dir/WinkRuntime" "$fw/"
    mv "$dir/module" "$fw/Modules/WinkRuntime.swiftmodule"
    resources "$fw" "$supported" MinimumOSVersion 17.0
    frameworks+=(-framework "$fw")
done

# A framework of a Mac has versions, and an app of Mac Catalyst that is archived is for both processors.
install_name=@rpath/WinkRuntime.framework/Versions/A/WinkRuntime
fw="$work/maccatalyst/WinkRuntime.framework"
support="$(xcrun --sdk macosx --show-sdk-path)/System/iOSSupport"
mkdir -p "$fw/Versions/A/Modules/WinkRuntime.swiftmodule" "$fw/Versions/A/Resources"
for arch in arm64 x86_64; do
    compile macosx "$arch-apple-ios17.0-macabi" "$arch-apple-ios-macabi" ios-arm64_x86_64-maccatalyst "$work/maccatalyst-$arch" \
        -Fsystem "$support/System/Library/Frameworks" -L "$support/usr/lib/swift" -Xcc -isystem -Xcc "$support/usr/include"
    mv "$work/maccatalyst-$arch/module/"* "$fw/Versions/A/Modules/WinkRuntime.swiftmodule/"
done
lipo -create "$work/maccatalyst-"*/WinkRuntime -output "$fw/Versions/A/WinkRuntime"
resources "$fw/Versions/A/Resources" MacOSX LSMinimumSystemVersion 14.0
ln -s A "$fw/Versions/Current"
for name in WinkRuntime Modules Resources; do ln -s "Versions/Current/$name" "$fw/$name"; done
frameworks+=(-framework "$fw")

xcodebuild -create-xcframework "${frameworks[@]}" -output "$work/WinkRuntime.xcframework"
zip="$assets/WinkRuntime.xcframework.zip"
# With -y the links of the framework for the Mac stay links.
(cd "$work"; /usr/bin/zip -qryX WinkRuntime.xcframework.zip WinkRuntime.xcframework)
mv "$work/WinkRuntime.xcframework.zip" "$zip"
checksum=$(swift package compute-checksum "$zip")
sed -e "s/@VERSION@/$version/g" -e "s/@CHECKSUM@/$checksum/g" "$templates/Package.swift.in" > "$stage/Package.swift"
bash "$templates/smoke.sh" "$zip" "$stage/Package.swift"
