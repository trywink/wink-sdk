"""Check the sample's local Maven dependency against the bridge or a native Android build. No Gradle execution."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import zipfile


ASSETS = {
    "LICENSE.md", "THIRD-PARTY-NOTICES.md", "android.js", "index.html", "wink-sealed.mjs",
    "fonts/Inter-Regular.woff2", "fonts/Inter-Medium.woff2", "fonts/Inter-SemiBold.woff2",
    "fonts/SpaceGrotesk-Bold.woff2", "fonts/LICENSE-Inter.txt", "fonts/LICENSE-SpaceGrotesk.txt",
    "transport/generated/pack-worker.mjs", "transport/generated/wink_transfer.wasm",
    "transport/generated/LICENSE", "transport/generated/THIRD_PARTY_NOTICES.md",
}
# Gradle scripts are executable. Pin the reviewed resolution and publication rules instead of
# inferring their meaning from a matching line in an arbitrary script. Only the SDK version varies.
RULES = {
    "settings.gradle.kts": "7f61af5a29d63735f27eb46bd2b0e9d5d926e7eba4320c6353940fb3a19a4e8e",
    "example/build.gradle.kts": "dfc534410f5501379bec7c0621a54698d1db5edb8a6b56c769b9af1699ba8c1a",
    "wink/build.gradle.kts": "ffbecbe9a6d629d37a667c3fadb1a975021b7207a196752b39324f557fedbdcc",
    "gradle.properties": "cbdbe9d2eeb4811596c1e2d80c1c3e228acb930b6a16ccb7155a8ea977eeba7c",
}
POM = "70f6d2d76321086aadd80d50af6357dd6c66064dda42dac8b90cf998987b5bd2"

NATIVE_RULES = {
    **RULES,
    "example/build.gradle.kts": "5414bcf3e96e8ea720c5cba232acad42387d2d57ea6e5de84ed54aa39c96bcfb",
    "wink/build.gradle.kts": "86ff7138070288b21d37459740b40ad9b692f61f9c7a998b127af3aa945efef2",
}
NATIVE_POM = "dfe6a0b2c30a926ca16dd0c475d3157f9529a4d8258d4adf94c00ae171195430"
FONTS = {"Inter-Regular.ttf", "Inter-SemiBold.ttf", "SpaceGrotesk-Bold.ttf", "LICENSE-Inter.txt", "LICENSE-SpaceGrotesk.txt"}
NATIVE_CLASSES = {"Wink", "Overlay", "WinkStartup", "WinkInitProvider", "NativeStyle", "DraftCounter", "AppCapture"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def reviewed(path, digest, mark="", version=""):
    text = path.read_text(encoding="utf-8")
    if mark:
        require(text.count(mark + version + '"') == 1, f"Wrong SDK version in {path}")
        text = text.replace(mark + version + '"', mark + 'VERSION"')
    require(hashlib.sha256(text.encode()).hexdigest() == digest, f"Review changed Maven rules in {path}")


def dependency(android, native=False):
    example = (android / "example/build.gradle.kts").read_text(encoding="utf-8")
    rules = NATIVE_RULES if native else RULES
    prefix = r"else " if native else ""
    versions = re.findall(r'(?m)^\s*' + prefix + r'debugImplementation\("dev\.trywink:wink:(\d+\.\d+\.\d+)"\)\s*$', example)
    require(len(versions) == 1, "Expected one fixed debugImplementation of dev.trywink:wink")
    version = versions[0]
    marks = {"example/build.gradle.kts": 'debugImplementation("dev.trywink:wink:', "wink/build.gradle.kts": 'val winkVersion = "'}
    for path, digest in rules.items():
        reviewed(android / path, digest, marks.get(path, ""), version)
    for pattern in ("*.gradle", "*.gradle.kts", "example/*.gradle", "wink/*.gradle", "buildSrc", "build-logic"):
        for path in android.glob(pattern):
            if path == android / ".gradle" and not path.is_symlink() and path.is_dir():
                continue  # Gradle creates this local cache before verifying a built checkout.
            require(path.relative_to(android).as_posix() in rules, f"Review alternate Gradle configuration {path}")
    return version


def unique(pairs):
    require(len(dict(pairs)) == len(pairs), "Duplicate Gradle metadata field")
    return dict(pairs)


def metadata(version, aar, data, native=False, paired=False):
    artifact = {"name": aar.name, "url": aar.name, "size": len(data)}
    for algo in ("sha512", "sha256", "sha1", "md5"):
        artifact[algo] = hashlib.new(algo, data, usedforsecurity=False).hexdigest()
    kotlin = {"group": "org.jetbrains.kotlin", "module": "kotlin-stdlib", "version": {"requires": "2.2.10"}}
    webkit = {"group": "androidx.webkit", "module": "webkit", "version": {"requires": "1.18.0"}}
    runtime = [kotlin] if native else [webkit, kotlin]
    if paired:
        runtime = [
            {"group": "dev.trywink", "module": "wink-transfer-android", "version": {"requires": "0.1.6"},
             "excludes": [{"group": "*", "module": "*"}],
             "thirdPartyCompatibility": {"artifactSelector": {"name": "wink-transfer-android", "type": "aar", "extension": "aar"}}},
            {"group": "org.bouncycastle", "module": "bcprov-jdk18on", "version": {"requires": "1.81"}},
            {"group": "com.google.code.gson", "module": "gson", "version": {"requires": "2.11.0"},
             "excludes": [{"group": "*", "module": "*"}]},
            kotlin,
        ]
    variants = []
    for usage, dependencies in (("api", [kotlin]), ("runtime", runtime)):
        variants.append({
            "name": f"debugVariantDebug{usage.title()}Publication",
            "attributes": {
                "org.gradle.category": "library", "org.gradle.dependency.bundling": "external",
                "org.gradle.libraryelements": "aar", "org.gradle.usage": "java-" + usage,
            },
            "dependencies": dependencies, "files": [artifact],
        })
    return {
        "formatVersion": "1.1",
        "component": {"group": "dev.trywink", "module": "wink", "version": version, "attributes": {"org.gradle.status": "release"}},
        "createdBy": {"gradle": {"version": "9.3.1"}}, "variants": variants,
    }


PAIRED_POM = "2c0212e056e282e82d4ea83f9f0bf7c28e15e56b9657aac7b5464f1deac16c34"
PAIRED_MANIFEST = "3e73165db71153b782f86fdd6e57dac6ed81cf997f8e2c2f34b16a6b1dc05c4c"
PAIRED_RULES = {
    "build.gradle.kts": "926b9008fd027d8f4e95feea81c53bb5f6107d9493544bcc4772a1fe12d8e98a",
    "settings.gradle.kts": "304422c6f6007d8a21f2aab22432394d9cd951c86eaf5a268fadf4c174f88c24",
    "gradle.properties": "cbdbe9d2eeb4811596c1e2d80c1c3e228acb930b6a16ccb7155a8ea977eeba7c",
    "src/main/AndroidManifest.xml": "571f2735faf5e857752ee057ac8ef63425576a721616c60b86ee5d4c0a2d682f",
    "src/debug/AndroidManifest.xml": "5675a37beb8629031cc06414870c116ac672e8f9047ddcfd01fb587ad15ed51f",
}


def check_package(directory, version, expected, native=False, paired=False):
    aar = directory / f"wink-{version}.aar"
    require(set(directory.iterdir()) == {aar.with_suffix(ext) for ext in (".aar", ".module", ".pom")}, "Unexpected Maven files")
    pom = aar.with_suffix(".pom").read_text(encoding="utf-8")
    tag = f"<version>{version}</version>"
    digest = hashlib.sha256(pom.replace(tag, "<version>VERSION</version>", 1).encode()).hexdigest()
    require(tag in pom and digest == (PAIRED_POM if paired else NATIVE_POM if native else POM),
            "Stale Wink POM or unreviewed dependencies")
    module = json.loads(aar.with_suffix(".module").read_bytes(), object_pairs_hook=unique)
    require(module == metadata(version, aar, aar.read_bytes(), native, paired), "Stale Gradle metadata or mismatched AAR")
    with zipfile.ZipFile(aar) as archive:
        names = archive.namelist()
        require(len(set(names)) == len(names), "Duplicate AAR entry")
        assets = {name for name in names if name.startswith("assets/") and not name.endswith("/")}
        inventory = FONTS | {"LICENSE.md"} if native else ASSETS
        require(assets == {"assets/dev.trywink/" + name for name in inventory}, "Wrong AAR asset inventory")
        for name in sorted(inventory):
            entry = archive.getinfo("assets/dev.trywink/" + name)
            data = expected[name]
            require(data and entry.file_size == len(data) and archive.read(entry) == data, "Stale or empty AAR asset " + name)


def zip_entries(file):
    # Compare the unpacked content, never ZIP entry order, timestamps or compression choices.
    with zipfile.ZipFile(file) as archive:
        entries = archive.infolist()
        require(len(entries) == len(set(archive.namelist())), "Duplicate archive entry")
        require(sum(entry.file_size for entry in entries) <= 64 * 1024 * 1024, "Oversized Android archive")
        result = {}
        for entry in entries:
            path = Path(entry.filename)
            require(not path.is_absolute() and ".." not in path.parts and "\\" not in entry.filename, "Invalid archive path")
            require(path.as_posix() + ("/" if entry.is_dir() else "") == entry.filename, "Ambiguous archive path")
            if not entry.is_dir():
                result[entry.filename] = archive.read(entry)
        return result


def normalized(file):
    contents = zip_entries(file)
    require("classes.jar" in contents, "Missing classes.jar")
    classes = zip_entries(io.BytesIO(contents.pop("classes.jar")))
    return contents, classes


def check_sources(root):
    android = root / "android"
    version = dependency(android, native=True)
    if (android / "development").exists():
        for path, digest in PAIRED_RULES.items():
            source = android / "development" / path
            data = source.read_bytes() if source.is_file() else b""
            if path == "build.gradle.kts":
                declaration = f'val winkVersion = "{version}-development"'.encode()
                require(data.count(declaration) == 1, "Unreviewed Android development build version")
                data = data.replace(declaration, b'val winkVersion = "VERSION-development"')
            require(hashlib.sha256(data).hexdigest() == digest,
                    "Unreviewed Android development build or manifest: " + path)
    return version


def check_release(root, archive, version):
    require(check_sources(root) == version, "Android version differs from the release")
    expected = {f"maven/dev/trywink/wink/{v}/wink-{v}.{ext}"
                for v in (version, version + "-development") for ext in ("aar", "module", "pom")}
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(archive) as package:
        names = package.namelist()
        require(len(names) == len(expected) and set(names) == expected, "Unexpected Android Maven archive layout")
        for entry in package.infolist():
            require(entry.file_size <= 100 * 1024 * 1024, "Oversized Maven file")
            target = Path(tmp) / entry.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(package.read(entry))
        check_native(root, maven=Path(tmp) / "maven")


def check_native(root, rebuilt=None, rebuilt_development=None, maven=None):
    android = root / "android"
    version = check_sources(root)
    packages = (maven or android / "maven") / "dev/trywink/wink"
    paired = version + "-development"
    development = (android / "development").exists() or (packages / paired).exists()
    if rebuilt is not None or rebuilt_development is not None:
        require(rebuilt is not None and development == (rebuilt_development is not None),
                "Provide an independent rebuild of every native variant")
    if development:
        require((android / "development").is_dir(), "Unreviewed Android development build")
        check_variant(root, packages, paired, rebuilt_development, paired=True)
    require({p.name for p in packages.iterdir()} <= {version, paired}, "Unexpected Maven version")
    check_variant(root, packages, version, rebuilt=rebuilt)


def check_variant(root, packages, version, rebuilt=None, paired=False):
    android = root / "android"
    directory = packages / version
    expected = {name: (root / "ios/Sources/Wink/Fonts" / name).read_bytes() for name in FONTS}
    expected["LICENSE.md"] = (root / "LICENSE.md").read_bytes()
    check_package(directory, version, expected, native=True, paired=paired)
    archive = directory / f"wink-{version}.aar"
    contents, classes = normalized(archive)
    main = android / "wink/src/main"
    images = {p.relative_to(main).as_posix(): p.read_bytes() for p in (main / "res/drawable").glob("wink_*.xml")}
    require(images and all(images.values()), "Missing native drawables")
    required = {"R.txt", "AndroidManifest.xml", "META-INF/com/android/build/gradle/aar-metadata.properties"}
    required.update("assets/dev.trywink/" + name for name in expected)
    require(set(contents) == required | images.keys(), "Unexpected native AAR inventory")
    require(all(contents[name] == data for name, data in images.items()), "Stale native drawable")
    sources = {p.stem for p in (main / "java/dev/trywink").glob("*.kt")}
    require(NATIVE_CLASSES <= sources, "Missing native Android source")
    require(all(f"dev/trywink/{name}.class" in classes for name in sources), "Missing native class")
    if paired:
        require(hashlib.sha256(contents["AndroidManifest.xml"]).hexdigest() == PAIRED_MANIFEST,
                "Unreviewed permissions or components in development AAR")
        for stem in ("LinkRelay", "WinkStateStore", "client/DeviceClient", "client/WinkDevelopment", "client/RelayOrigin"):
            require("dev/trywink/" + stem + ".class" in classes, "Missing development class " + stem)
            require((android / "development/src/client/java/dev/trywink" / (stem + ".kt")).is_file(),
                    "Missing development source " + stem)
    for name, data in classes.items():
        if name == "META-INF/wink.kotlin_module":
            continue
        require(name.startswith("dev/trywink/") and name.endswith(".class") and data.startswith(b"\xca\xfe\xba\xbe"),
                "Unexpected data in classes.jar")
        require(not re.search(rb"androidx?[./]webkit|WebView|AppPage|Loopback", data, re.IGNORECASE), "Non-native class in " + name)
    # This optional input comes from a separate offline build supplied by the reviewer, never the candidate.
    if rebuilt is not None:
        require(root.resolve() not in rebuilt.resolve(strict=True).parents and not rebuilt.samefile(archive),
                "Rebuild must come from outside the candidate")
        require((contents, classes) == normalized(rebuilt), "AAR differs from the independent rebuild")


def check(root):
    android = root / "android"
    version = dependency(android)
    generated = android / "wink/build/generated/winkAssets/dev.trywink"
    expected = {p.relative_to(generated).as_posix(): p.read_bytes() for p in generated.rglob("*") if p.is_file()}
    # Gradle copies the root license in bundleWink.doLast, after the Node bridge build.
    license_text = (root / "LICENSE.md").read_bytes()
    require(expected.setdefault("LICENSE.md", license_text) == license_text, "Stale generated Wink license")
    require(set(expected) == ASSETS, "Wrong generated Android asset inventory")
    check_package(android / "maven/dev/trywink/wink" / version, version, expected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rebuilt", type=Path, help="compare a native AAR against a separate offline build")
    parser.add_argument("--rebuilt-development", type=Path, help="also compare the development AAR from the offline build")
    parser.add_argument("--release", nargs=2, metavar=("ZIP", "VERSION"))
    args = parser.parse_args()
    try:
        if args.release:
            check_release(Path.cwd(), *args.release)
        elif args.rebuilt or args.rebuilt_development:
            check_native(Path.cwd(), args.rebuilt, args.rebuilt_development)
            print("Native Maven package matches the supplied rebuild. Runtime evidence still required.")
        else:
            check(Path.cwd())
            print(f"Verified the sample's AAR, {len(ASSETS)} assets and both Maven metadata files")
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        sys.exit(f"Android package parity failed: {error}")
