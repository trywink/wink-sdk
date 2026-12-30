"""Check the example as packaged, including its merged manifests and DEX class definitions."""

import io
import os
import re
import struct
import subprocess
import zipfile
from pathlib import Path

android = Path(__file__).resolve().parents[1]
apks = android / "example/build/outputs/apk"
aapt = Path(os.environ["ANDROID_HOME"]) / "build-tools/36.1.0/aapt2"
provider = '"dev.trywink.WinkInitProvider"'
authority = '"dev.trywink.example.dev.trywink.init"'
debug_app = b"Ldev/trywink/example/DebugApplication;"


def check_manifest(tree, debug):
    # Read each element's own attributes only. A private sibling must never mask
    # an exported provider. aapt2's indentation varies with the namespace count.
    applications, providers = [], []
    for element in re.split(r"(?m)^[ \t]*E: ", tree)[1:]:
        kind = element.split()[0]
        if kind not in ("application", "provider"):
            continue
        attributes = {}
        for key, value in re.findall(
            r"(?m)^[ \t]*A: http://schemas.android.com/apk/res/android:(\w+)\(0x[0-9a-fA-F]+\)=(.+)$", element
        ):
            if key in attributes:
                raise AssertionError(f"Duplicate {kind} attribute {key}")
            attributes[key] = value.partition(" (Raw:")[0].strip()
        if kind == "application":
            applications.append(attributes)
        elif attributes.get("name") == provider or attributes.get("authorities") == authority:
            providers.append(attributes)

    if len(applications) != 1 or applications[0].get("debuggable", "false") != str(debug).lower():
        raise AssertionError("Wrong application debug flag")
    if not debug:
        if "dev.trywink.WinkInitProvider" in tree or ".dev.trywink.init" in tree:
            raise AssertionError("Unexpected Wink initializer in the release manifest")
        return
    if len(providers) != 1:
        raise AssertionError("Expected one Wink provider")
    init = providers[0]
    if init.get("name") != provider or init.get("authorities") != authority or init.get("exported") != "false":
        raise AssertionError("Expected a private Wink provider with the app's authority")
    for component in (applications[0], init):
        if component.get("enabled", "true") != "true" or "process" in component:
            raise AssertionError("Expected enabled startup in the sample's default process")


def definitions(dex):
    # Follow class_defs -> type_ids -> string_ids. A descriptor in a string
    # constant or a reference to a missing class is not a class definition.
    if not dex.startswith(b"dex\n"):
        raise AssertionError("Invalid DEX header")

    def read(offset):
        return struct.unpack_from("<I", dex, offset)[0]

    strings, types, count, classes = read(60), read(68), read(96), read(100)
    for index in range(count):
        class_index = read(classes + 32 * index)
        descriptor = read(types + 4 * class_index)
        pos = read(strings + 4 * descriptor)
        while dex[pos] & 0x80:  # Skip the ULEB128 length before the MUTF-8 data.
            pos += 1
        yield dex[pos + 1:dex.index(b"\0", pos + 1)]


def assets(archive):
    names = archive.namelist()
    if len(names) != len(set(names)):
        raise AssertionError(f"Duplicate entries in {archive.filename}")
    return {n: archive.read(n) for n in names if n.startswith("assets/dev.trywink/") and not n.endswith("/")}


def reject_web_runtime(archive):
    for name in archive.namelist():
        if name.endswith((".js", ".mjs", ".html", ".wasm", ".so")):
            raise AssertionError(f"Unexpected runtime asset {name}")


def library():
    build = (android / "example/build.gradle.kts").read_text()
    version, = re.findall(r'debugImplementation\("dev\.trywink:wink:([\w.-]+)"\)', build)
    with zipfile.ZipFile(android / f"maven/dev/trywink/wink/{version}/wink-{version}.aar") as aar:
        bundled = assets(aar)
        with zipfile.ZipFile(io.BytesIO(aar.read("classes.jar"))) as jar:
            classes = {b"L" + n[:-6].encode() + b";" for n in jar.namelist() if n.endswith(".class")}
            for name in jar.namelist():
                if name.endswith(".class") and any(token in jar.read(name) for token in (b"android/webkit/", b"androidx/webkit/")):
                    raise AssertionError(f"Web runtime reference in {name}")
        reject_web_runtime(aar)
    required = {"LICENSE.md", "LICENSE-Inter.txt", "LICENSE-SpaceGrotesk.txt",
                "Inter-Regular.ttf", "Inter-SemiBold.ttf", "SpaceGrotesk-Bold.ttf"}
    if not all(bundled.values()) or set(bundled) != {f"assets/dev.trywink/{file}" for file in required}:
        raise AssertionError("Unexpected or missing native SDK assets")
    for name in ("Wink", "Overlay", "WinkInitProvider", "WinkStartup"):
        if f"Ldev/trywink/{name};".encode() not in classes:
            raise AssertionError(f"Missing library class {name}")
    return bundled, classes


def check(apk, debug, bundled, classes):
    manifest = subprocess.check_output([aapt, "dump", "permissions", apk], text=True)
    permissions = [line for line in manifest.splitlines() if line.startswith("uses-permission")]
    expected = []
    if permissions != expected:
        raise AssertionError(f"Unexpected permissions in {apk.name}: {permissions}")
    tree = subprocess.check_output([aapt, "dump", "xmltree", "--file", "AndroidManifest.xml", apk], text=True)
    check_manifest(tree, debug)
    with zipfile.ZipFile(apk) as archive:
        reject_web_runtime(archive)
        if assets(archive) != (bundled if debug else {}):
            raise AssertionError(f"Unexpected, changed or missing Wink assets in {apk.name}")
        dex = [n for n in archive.namelist() if re.fullmatch(r"classes[0-9]*\.dex", n)]
        if not dex:
            raise AssertionError(f"Missing DEX files in {apk.name}")
        for path in dex:
            if any(token in archive.read(path) for token in (b"Landroid/webkit/WebView;", b"Landroidx/webkit/")):
                raise AssertionError("Found a web runtime in the sample")
        defined = {name for path in dex for name in definitions(archive.read(path))}
        if debug:
            missing = (classes | {debug_app}) - defined
            if missing:
                raise AssertionError(f"Missing debug classes: {sorted(missing)}")
        elif debug_app in defined or any(n.startswith(b"Ldev/trywink/") and
                                         not n.startswith(b"Ldev/trywink/example/") for n in defined):
            raise AssertionError("Unexpected Wink classes in release")
    print(f"{apk.name} OK")


if __name__ == "__main__":
    package = library()
    check(apks / "debug/example-debug.apk", True, *package)
    check(apks / "release/example-release-unsigned.apk", False, *package)
