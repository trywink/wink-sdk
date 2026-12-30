"""Regression cases for the aapt2 XML tree in the sample APK verifier."""

import runpy
import unittest
from pathlib import Path

check_manifest = runpy.run_path(str(Path(__file__).with_name("verify-apks.py")))["check_manifest"]
NS = "http://schemas.android.com/apk/res/android:"
APPLICATION = f"""      E: application (line=13)
        A: {NS}debuggable(0x0101000f)=true
"""
PROVIDER = f"""          E: provider (line=31)
            A: {NS}name(0x01010003)="dev.trywink.WinkInitProvider"
            A: {NS}exported(0x01010010)=false
            A: {NS}authorities(0x01010018)="dev.trywink.example.dev.trywink.init"
"""
SERVICE = f"""          E: service (line=35)
            A: {NS}exported(0x01010010)=false
"""


class ManifestTests(unittest.TestCase):
    def test_components_are_independent(self):
        check_manifest(APPLICATION + PROVIDER + SERVICE, True)
        check_manifest(APPLICATION.replace("=true", "=false"), False)
        with self.assertRaises(AssertionError):
            check_manifest(APPLICATION + PROVIDER.replace("=false", "=true") + SERVICE, True)

    def test_debug_provider(self):
        for invalid in (
            "",
            PROVIDER * 2,
            PROVIDER.replace(".init", ".other"),
            PROVIDER.replace("WinkInitProvider", "OtherProvider"),
            PROVIDER + f"            A: {NS}enabled(0x0101000e)=false\n",
            PROVIDER + f'            A: {NS}process(0x01010011)=":another"\n',
        ):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                check_manifest(APPLICATION + invalid, True)

    def test_release(self):
        for invalid in (APPLICATION, APPLICATION.replace("=true", "=false") + PROVIDER):
            with self.subTest(invalid=invalid), self.assertRaises(AssertionError):
                check_manifest(invalid, False)


if __name__ == "__main__":
    unittest.main()
