"""Exercise the cross-repository handoff without credentials, a network, or a release."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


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
            "GITHUB_EVENT_NAME": "push",
            "WINK_DELIVERY_BOT_ID": "42",
            "GITHUB_OUTPUT": str(self.work / "output"),
            "WINK_HOST_SHA": HOST,
            "TMPDIR": str(self.work),
        }
        gh = self.work / "gh"
        gh.write_text("""#!/bin/bash
set -eu
case "$*" in
    *POST*|*PATCH*|*DELETE*|*PUT*) exit 99 ;;
    *trywink/wink-sdk/releases?per_page=100) cat "$HOME/draft" ;;
    *trywink/wink-sdk/releases/assets/9|*trywink/wink-sdk/releases/assets/10) printf fixture ;;
    *) exit 2 ;;
esac
""")
        gh.chmod(0o700)
        for command in ["git", "hdiutil"]:
            mock = self.work / command
            mock.write_text('#!/bin/bash\ntouch "$HOME/unexpected"\nexit 99\n')
            mock.chmod(0o700)
        self.assets = [dict(id=i, name=n, state="uploaded", size=7, uploader=dict(id=42),
                            digest="sha256:" + hashlib.sha256(b"fixture").hexdigest())
                       for i, n in enumerate(["Wink.dmg", "Wink-FFmpeg-source.tar.gz"], 9)]
        self.draft = dict(draft=True, prerelease=True, tag_name=f"delivery/{VERSION}/{SDK}",
                          target_commitish=SDK, author=dict(id=42, type="Bot"),
                          body=f"WinkHostCommit={HOST}", assets=self.assets)

    def command(self, name="installer", directory=None):
        (self.work / "draft").write_text(json.dumps([[self.draft]]))
        return subprocess.run(["bash", f"scripts/release/{name}.sh", VERSION, str(directory or self.dist)],
                              cwd=ROOT, env=self.env, capture_output=True, text=True, timeout=8)

    def test_exact_delivery(self):
        result = self.command()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.work / "output").read_text(), f"host={HOST}\n")
        self.assertEqual(sorted(f.name for f in self.dist.iterdir()), ["Wink-FFmpeg-source.tar.gz", "Wink.dmg"])

    def test_rejects_mismatches(self):
        for obj, key, wrong in [
            (self.draft, "draft", False), (self.draft, "prerelease", False),
            (self.draft, "target_commitish", HOST), (self.draft, "body", "other"),
            (self.draft["author"], "id", 1), (self.draft["author"], "type", "User"),
            (self.assets[0], "name", "../unexpected"), (self.assets[0], "state", "open"),
            (self.assets[1]["uploader"], "id", 1), (self.assets[0], "digest", "sha256:"+"0"*64),
            (self.env, "GITHUB_REF", "refs/heads/main"), (self.env, "WINK_DELIVERY_BOT_ID", ""),
        ]:
            with self.subTest(key=key):
                previous = obj[key]
                obj[key] = wrong
                self.assertNotEqual(self.command().returncode, 0)
                self.assertFalse((self.work / "output").exists())
                obj[key] = previous

    def test_recovery_is_main_only_and_version_specific(self):
        self.env.update(GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                        WINK_RECOVER_010="52824462750")
        def source():
            return subprocess.run(["bash", "-c", "source scripts/release/source.sh; release_source 0.1.0"],
                                  cwd=ROOT, env=self.env, capture_output=True, text=True)
        self.assertEqual(source().stdout.strip(), "959dcdbdf5659b3e392788706cfa01031e03645c")
        self.assertNotEqual(self.command().returncode, 0)
        self.env["GITHUB_REF"] = "refs/heads/another"
        self.assertNotEqual(source().returncode, 0)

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
