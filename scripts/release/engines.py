"""Build development packages and check their contents again after artifact download."""
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import zipfile

mode, version, destination, *inputs = sys.argv[1:]
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
    raise SystemExit("Invalid version")
dist = Path(destination)
dist.mkdir(parents=True, exist_ok=True)
unity = dist / f"wink-unity-v{version}.tgz"
webgl = dist / f"wink-unity-webgl-v{version}.tgz"
unreal = dist / f"wink-unreal-v{version}.zip"
mac = "Plugins/macOS/libWinkClient.dylib"
client = "Binaries/Mac/libWinkClient.dylib"
generated = ["Plugins/WebGL/WinkUnityClient.jspre", "Plugins/WebGL/WinkUnityClient.jspre.meta"]
generated += ["Generated~/WebGL/" + name for name in
              ("LICENSE", "THIRD_PARTY_NOTICES.md", "pack-worker.mjs", "wink_transfer.wasm")]


def check_inputs(platform, files):
    # Keep build receipts outside the public release assets.
    receipt = dist.parent / f"engine-{platform}.json"
    hashes = {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}
    if mode == "verify":
        if hashes != json.loads(receipt.read_text()):
            raise SystemExit(f"{platform} package differs from build inputs")
    else:
        receipt.write_text(json.dumps(hashes, sort_keys=True) + "\n")


def sources(root, manifest, field, prefix):
    paths = subprocess.check_output(["git", "ls-files", "-z", root]).decode().split("\0")
    files = {}
    for path in filter(None, paths):
        relative = Path(path).relative_to(root)
        if relative.parts[0] in (".gitignore", "Tests~", "Native~"):
            continue
        if Path(path).is_symlink() or relative.suffix in (".dylib", ".dll", ".so"):
            raise SystemExit(f"Unexpected source: {path}")
        files[prefix + str(relative)] = Path(path).read_bytes()
    data = json.loads(files[prefix + manifest])
    data[field] = version
    files[prefix + manifest] = (json.dumps(data, indent=2) + "\n").encode()
    return files


def upm(path, files):
    with tarfile.open(path, "w:gz") as archive:
        for name, data in sorted(files.items()):
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o755 if name.endswith(".dylib") else 0o644
            archive.addfile(info, io.BytesIO(data))


def read_upm(path):
    files = {}
    with tarfile.open(path, "r:gz") as archive:
        for item in archive:
            if not item.isfile() or item.name in files or not item.size:
                raise SystemExit(f"Invalid entry: {item.name}")
            files[item.name] = archive.extractfile(item).read()
    return files


base = sources("unity", "package.json", "version", "package/")
plugin = sources("unreal/Wink", "Wink.uplugin", "VersionName", "Wink/")
plugin["Wink/LICENSE.md"] = Path("LICENSE.md").read_bytes()
if mode == "web":
    folder, = map(Path, inputs)
    assets = {"package/" + name: (folder / name).read_bytes() for name in generated}
    check_inputs("webgl", assets)
    upm(webgl, {**base, **assets})
    sys.exit()

base["package/Plugins/macOS.meta"] = Path("unity/Native~/macOS.meta").read_bytes()
base["package/" + mac + ".meta"] = Path("unity/Native~/libWinkClient.dylib.meta").read_bytes()


def notices(read):
    for name in ("LICENSE", "THIRD_PARTY_NOTICES.md"):
        data = read(name)
        base["package/Notices~/WinkTransfer/" + name] = data
        plugin["Wink/Notices/WinkTransfer/" + name] = data


if mode == "apple":
    library, = map(Path, inputs)
    subprocess.run(["lipo", library, "-verify_arch", "arm64"], check=True)
    subprocess.run(["codesign", "--verify", library], check=True)
    transfer = library.parent / ".build/checkouts/wink-transfer"
    notices(lambda name: (transfer / name).read_bytes())
    binary = library.read_bytes()
    check_inputs("mac", {mac: binary})
    upm(unity, {**base, "package/" + mac: binary})
    with zipfile.ZipFile(unreal, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(plugin.items()):
            archive.writestr(name, data)
        archive.write(library, "Wink/" + client)
elif mode == "verify":
    browser = read_upm(webgl)
    notices(lambda name: browser["package/Generated~/WebGL/" + name])
    check_inputs("webgl", {"package/" + name: browser.pop("package/" + name) for name in generated})
    desktop = read_upm(unity)
    binary = desktop.pop("package/" + mac)
    check_inputs("mac", {mac: binary})
    with zipfile.ZipFile(unreal) as archive:
        expected = {**plugin, "Wink/" + client: binary}
        if sorted(archive.namelist()) != sorted(expected) or any(
                (entry.external_attr >> 16) & 0o170000 == 0o120000
                or archive.read(entry) != expected[entry.filename] for entry in archive.infolist()):
            raise SystemExit("Unreal plugin or client mismatch")
    if desktop != base or browser != sources("unity", "package.json", "version", "package/"):
        raise SystemExit("Unexpected Unity package contents")
else:
    raise SystemExit("Expected web, apple or verify")
