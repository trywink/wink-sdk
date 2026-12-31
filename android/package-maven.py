"""Assemble the local Android Maven repository or archive its verified files for release."""

import argparse
from pathlib import Path
import re
import shutil
import zipfile


ANDROID = Path(__file__).resolve().parent
MAVEN = ANDROID / "maven"
MODULE = MAVEN / "dev/trywink/wink"
BUILD = (ANDROID / "wink/build.gradle.kts").read_text(encoding="utf-8")
VERSION, = re.findall(r'(?m)^val winkVersion = "(\d+\.\d+\.\d+)"$', BUILD)
VERSIONS = (VERSION, VERSION + "-development")


def assemble_development():
    build = ANDROID / "development/build"
    version = VERSIONS[1]
    directory = MODULE / version
    directory.mkdir(parents=True, exist_ok=True)
    for extension, source in (
        ("aar", "outputs/aar/wink-debug.aar"),
        ("pom", "publications/wink/pom-default.xml"),
        ("module", "publications/wink/module.json"),
    ):
        shutil.copyfile(build / source, directory / f"wink-{version}.{extension}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", action="version", version=VERSION)
    parser.add_argument("--zip", type=Path, help="archive the already verified repository without rebuilding")
    args = parser.parse_args()
    if MAVEN.is_symlink() or any(p.is_symlink() for p in MAVEN.rglob("*")):
        raise SystemExit("Unexpected symlink in Android Maven repository")
    if args.zip is None:
        assemble_development()

    expected = {MODULE / version / f"wink-{version}.{ext}"
                for version in VERSIONS for ext in ("aar", "module", "pom")}
    if {p for p in MAVEN.rglob("*") if not p.is_dir()} != expected:
        raise SystemExit("Expected both AARs and their Maven and Gradle metadata")
    if args.zip is not None:
        args.zip.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(args.zip, "w") as archive:
            for path in sorted(expected):
                entry = zipfile.ZipInfo(path.relative_to(ANDROID).as_posix())
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)


if __name__ == "__main__":
    main()
