#!/bin/bash
# Called in the staging directory after building both the library and exported.txt.
set -euo pipefail
case "${1:-}" in
    client) flags=() ;;
    loopback-test) flags=(-DWINK_ENGINE_LAB) ;;
    *) exit 2 ;;
esac
generated=$(find .build -name Wink-Swift.h -type f -print | LC_ALL=C sort | head -n 1)
test -s "$generated"
# Compare the actual C entry points emitted by Swift against the public headers.
# Clang will reject changes in argument types, arity, return types and pointer mutability.
{
    printf '#include "%s"\n' WinkClient.h WinkVideo.h WinkVoice.h
    sed -nE '/^SWIFT_EXTERN .* wink_(client|voice|video)_/ {
        s/^SWIFT_EXTERN //
        s/ _Nullable//g
        s/ _Nonnull//g
        s/\) SWIFT_NOEXCEPT.*;/);/
        p
    }' "$generated"
} > check-abi.c
clang -std=c17 -Werror -fsyntax-only "${flags[@]+"${flags[@]}"}" check-abi.c
sed -nE 's/^[^ ]+ (wink_[a-z_]+)\(.*/_\1/p' check-abi.c | LC_ALL=C sort > generated.txt
diff -u exported.txt generated.txt
head -n 3 check-abi.c | clang -std=c17 -E -P "${flags[@]+"${flags[@]}"}" -x c - |
    sed -nE 's/^[^ ]+ (wink_[a-z_]+)\(.*/_\1/p' | LC_ALL=C sort > declared.txt
diff -u exported.txt declared.txt

# Validate the linked binary, including the release configuration with lab exports removed.
clang -std=c17 -Wall -Wextra -Werror -UNDEBUG -I. "$(dirname "$0")/glyph-test.c" \
    -L. -lWinkClient -Wl,-rpath,@loader_path -o glyph-test
./glyph-test
