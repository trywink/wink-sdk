"""Exercise the cross-repository handoff without credentials, a network, or a release."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile


ROOT = Path(__file__).resolve().parents[2]
HOST = "a" * 40
SDK = "b" * 40
VERSION = "1.2.3"


class InstallerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)
        self.dist = self.work / "dist"
        self.env = {
            "PATH": f"{self.work}:/usr/bin:/bin:/sbin:/usr/sbin:/opt/homebrew/bin:/usr/local/bin",
            "HOME": str(self.work),
            "GITHUB_REF": "refs/tags/build/" + VERSION,
            "GITHUB_REPOSITORY": "trywink/wink-sdk",
            "GITHUB_SHA": SDK,
            "GH_TOKEN": "fixture",
            "GITHUB_OUTPUT": str(self.work / "output"),
            "WINK_HOST_SHA": HOST,
            "TMPDIR": str(self.work),
        }
        gh = self.work / "gh"
        gh.write_text("""#!/bin/bash
set -eu
case "$*" in
    *POST*|*PATCH*|*DELETE*|*PUT*) exit 99 ;;
    *workflows/mac-installer.yml/runs*) printf '{"workflow_runs":[{"id":6,"display_title":"other"},{"id":5,"display_title":"Wink 1.2.3 for %s"}]}' "$GITHUB_SHA" ;;
    *actions/runs/5) cat "$HOME/run" ;;
    *actions/runs/5/artifacts) cat "$HOME/assets" ;;
    *actions/artifacts/9/zip) cat "$HOME/file.zip" ;;
    *) exit 2 ;;
esac
""")
        gh.chmod(0o700)
        for command in ["git", "hdiutil"]:
            mock = self.work / command
            mock.write_text('#!/bin/bash\ntouch "$HOME/unexpected"\nexit 99\n')
            mock.chmod(0o700)
        self.run_info = dict(id=5, display_title=f"Wink {VERSION} for {SDK}", path=".github/workflows/mac-installer.yml", event="workflow_dispatch",
                             head_branch="main", head_sha=HOST, status="completed", conclusion="success")
        self.asset = dict(id=9, name=f"wink-mac-{VERSION}-{SDK}", expired=False, workflow_run=dict(id=5, head_sha=HOST))
        self.bundle(["Wink.dmg", "Wink-FFmpeg-source.tar.gz"])

    def bundle(self, files):
        path = self.work / "file.zip"
        with zipfile.ZipFile(path, "w") as archive:
            for name in files:
                archive.writestr(name, name)
        self.asset["digest"] = "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()

    def command(self, name="installer", directory=None):
        (self.work / "run").write_text(json.dumps(self.run_info))
        (self.work / "assets").write_text(json.dumps(dict(artifacts=[self.asset])))
        return subprocess.run(["bash", f"scripts/release/{name}.sh", VERSION, str(directory or self.dist)],
                              cwd=ROOT, env=self.env, capture_output=True, text=True, timeout=8)

    def test_exact_dispatch(self):
        result = self.command()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.work / "output").read_text(), f"host={HOST}\n")
        self.assertEqual((self.dist / "Wink.dmg").read_bytes(), b"Wink.dmg")

    def test_rejects_stale_failed_or_tampered_builds(self):
        for obj, key, wrong in [
            (self.run_info, "id", 4), (self.run_info, "conclusion", "failure"), (self.run_info, "head_branch", "other"),
            (self.asset, "name", "wink-mac-old"), (self.asset, "expired", True), (self.run_info, "display_title", "wrong version"), (self.asset, "digest", "sha256:" + "0" * 64),
            (self.asset["workflow_run"], "head_sha", SDK), (self.asset["workflow_run"], "id", 4),
            (self.env, "GITHUB_REF", "refs/heads/main"), (self.env, "GH_TOKEN", ""),
        ]:
            with self.subTest(key=key):
                previous = obj[key]
                obj[key] = wrong
                self.assertNotEqual(self.command().returncode, 0)
                self.assertFalse((self.work / "output").exists())
                obj[key] = previous

    def test_rejects_partial_and_extra_files(self):
        for files in [["Wink.dmg"], ["Wink-FFmpeg-source.tar.gz"], ["Wink.dmg", "Wink-FFmpeg-source.tar.gz", "../extra"]]:
            self.bundle(files)
            self.assertNotEqual(self.command().returncode, 0)
            self.assertFalse((self.work / "extra").exists())

    def test_verification_and_publish_require_both_files_before_side_effects(self):
        self.dist.mkdir()
        for name in [None, "Wink.dmg", "Wink-FFmpeg-source.tar.gz"]:
            if name:
                (self.dist / name).write_bytes(b"fixture")
            self.assertNotEqual(self.command("publish").returncode, 0)
            if name != "Wink-FFmpeg-source.tar.gz":
                self.assertNotEqual(self.command("verify", self.work).returncode, 0)
            self.assertFalse((self.work / "unexpected").exists())


if __name__ == "__main__":
    unittest.main()
