set -eu
umask 077
s="$1/ios/Sources"
fixture=$2
w="$s/Wink"
b="$HOME/modules"
mkdir -p "$b" evidence/media
package=wink_sdk
if [[ -n ${WINK_APPLE_PEER_CACHE:-} ]]; then
    b="$WINK_APPLE_PEER_CACHE/.build/debug"
    package=peer
fi
opts=(-j 4 -module-cache-path "$HOME/cache" -swift-version 6 -target arm64-apple-macos26.0 -package-name "$package" -I "$b" -parse-as-library -whole-module-optimization)
for m in WinkProtocol WinkSealed; do
    if [[ -n ${WINK_APPLE_PEER_CACHE:-} ]]; then
        diff -qr "$WINK_APPLE_PEER_CACHE/Sources/$m" "$s/$m"
        compiler=$(xcrun swiftc --version 2>&1 | sed -n 's/^.*Apple Swift version/Apple Swift version/p')
        test -n "$compiler"
        strings "$b/$m.swiftmodule/arm64-apple-macos.swiftmodule" | grep -F "$compiler" >/dev/null
        shasum -a 256 "$b/$m.o" "$b/$m.swiftmodule/arm64-apple-macos.swiftmodule"
        continue
    fi
    xcrun swiftc "${opts[@]}" -module-name "$m" -emit-module -emit-module-path "$b/$m.swiftmodule" -emit-object -o "$b/$m.o" "$s/$m"/*.swift
done
xcrun swiftc "${opts[@]}" "$w"/{Courier,Transport,Relay}/*.swift "$w"/{LocalNames,Text/UserText,Recording/VoiceNote,Recording/RecordingFile,Queue/ChannelLight,Queue/DeliveryNotice,Pairing/PairingAgreement,Pairing/PairingRelay,Pairing/PairingCode,Pairing/PairingExchange,Media/WinkMedia,Media/WinkMedia+Kind,Media/WinkMedia+Duration,Media/WinkMedia+Log}.swift "$b"/Wink{Protocol,Sealed}.o "$fixture"/*.swift -o "$HOME/probe"
python3 -IB "$fixture/large.py"
