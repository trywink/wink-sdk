"""Check the dedicated Android loopback sample without changing the distribution checks."""
from pathlib import Path
import runpy
import subprocess
import zipfile

checks = runpy.run_path(str(Path(__file__).with_name("verify-apks.py")))
apks, aapt = checks["apks"], checks["aapt"]
checks["check"](apks / "release/example-release-unsigned.apk", False, {}, set())
for debug in (False, True):
    apk = apks / ("debug/example-debug.apk" if debug else "release/example-release-unsigned.apk")
    manifest = subprocess.check_output([aapt, "dump", "permissions", apk], text=True)
    permissions = [line for line in manifest.splitlines() if line.startswith("uses-permission")]
    assert permissions == (["uses-permission: name='android.permission.INTERNET'"] if debug else [])
    tree = subprocess.check_output([aapt, "dump", "xmltree", "--file", "AndroidManifest.xml", apk], text=True)
    checks["check_manifest"](tree, debug)
    assert ("dev.trywink.example.LabApplication" in tree) == debug
    assert ("networkSecurityConfig" in tree) == debug
    with zipfile.ZipFile(apk) as archive:
        checks["reject_web_runtime"](archive)
        classes = set()
        for path in archive.namelist():
            if not path.endswith(".dex"):
                continue
            data = archive.read(path)
            assert b"Landroid/webkit/WebView;" not in data and b"Landroidx/webkit/" not in data
            classes.update(checks["definitions"](data))
        for name in (b"dev/trywink/lab/LabWire", b"dev/trywink/lab/LabDevice", b"dev/trywink/lab/LoopbackSession",
                     b"dev/trywink/LinkRelay", b"dev/trywink/PairingPanel", b"dev/trywink/example/LabApplication",
                     b"org/bouncycastle/pqc/crypto/xwing/XWingKEMExtractor"):
            assert (b"L" + name + b";" in classes) == debug, name
        assert not any(b"LoopbackDeviceTest" in name for name in classes)
print("PASS lab-only network permission, Kotlin SDK, native controls, provider and sample with no web runtime")
