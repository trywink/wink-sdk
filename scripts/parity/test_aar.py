"""Exercise the Android Maven gate even on branches without the optional Android tree."""
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import aar


class AndroidPackageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.android = self.root / "android"
        self.version = "0.1.0"
        self.example = self.android / "example/build.gradle.kts"
        self.generated = self.android / "wink/build/generated/winkAssets/dev.trywink"
        self.folder = self.android / "maven/dev/trywink/wink" / self.version
        self.folder.mkdir(parents=True)
        self.archive = self.folder / "wink-0.1.0.aar"
        self.module = self.archive.with_suffix(".module")
        self.pom = self.archive.with_suffix(".pom")
        # Small reviewed input stand-ins. Exercise the same version substitution and digest checks.
        rules = {
            "example/build.gradle.kts": 'debugImplementation("dev.trywink:wink:VERSION")',
            "wink/build.gradle.kts": 'val winkVersion = "VERSION"',
            "settings.gradle.kts": 'maven { url = uri("maven") }',
            "gradle.properties": "android.useAndroidX=true",
        }
        digests = {}
        for name, content in rules.items():
            path = self.android / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content.replace("VERSION", self.version))
            digests[name] = hashlib.sha256(content.encode()).hexdigest()
        pom = "<project><version>VERSION</version><packaging>aar</packaging></project>"
        self.pom.write_text(pom.replace("VERSION", self.version))
        pins = patch.multiple(aar, RULES=digests, POM=hashlib.sha256(pom.encode()).hexdigest())
        pins.start()
        self.addCleanup(pins.stop)
        self.assets = {}
        for name in aar.ASSETS:
            path = (self.root if name == "LICENSE.md" else self.generated) / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(name.encode())
            self.assets["assets/dev.trywink/" + name] = path.read_bytes()
        self.publish()

    def publish(self, native=False):
        with zipfile.ZipFile(self.archive, "w") as archive:
            for name, data in self.assets.items():
                archive.writestr(name, data)
        model = aar.metadata(self.version, self.archive, self.archive.read_bytes(), native)
        self.module.write_text(json.dumps(model))

    @staticmethod
    def encoded(entries, compression=zipfile.ZIP_STORED):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w", compression) as archive:
            for name, value in entries.items():
                archive.writestr(name, value)
        return data.getvalue()

    def test_transfer_is_pinned_to_the_development_runtime(self):
        for paired in (False, True):
            model = aar.metadata(self.version, self.archive, b"example", native=True, paired=paired)
            for variant in model["variants"]:
                transfer = [d for d in variant["dependencies"] if d["module"] == "wink-transfer-android"]
                if paired and variant["attributes"]["org.gradle.usage"] == "java-runtime":
                    self.assertEqual(len(transfer), 1)
                    self.assertEqual(transfer[0]["version"], {"requires": "0.1.6"})
                    self.assertEqual(transfer[0]["thirdPartyCompatibility"]["artifactSelector"]["extension"], "aar")
                    self.assertEqual(transfer[0]["excludes"], [{"group": "*", "module": "*"}])
                else:
                    self.assertEqual(transfer, [])

    def native(self):
        self.example.write_text("else " + self.example.read_text())
        example = self.example.read_text().replace(self.version, "VERSION")
        rules = {**aar.RULES, "example/build.gradle.kts": hashlib.sha256(example.encode()).hexdigest()}
        pins = patch.multiple(aar, NATIVE_RULES=rules, NATIVE_POM=aar.POM)
        pins.start()
        self.addCleanup(pins.stop)
        fonts = self.root / "ios/Sources/Wink/Fonts"
        fonts.mkdir(parents=True)
        for name in aar.FONTS:
            (fonts / name).write_bytes(name.encode())
        self.assets = {"assets/dev.trywink/" + name: name.encode() for name in aar.FONTS | {"LICENSE.md"}}
        self.assets.update({"R.txt": b"R", "AndroidManifest.xml": b"manifest",
                            "META-INF/com/android/build/gradle/aar-metadata.properties": b"metadata"})
        main = self.android / "wink/src/main"
        drawable = "res/drawable/wink_mark.xml"
        (main / drawable).parent.mkdir(parents=True)
        (main / drawable).write_bytes(b"image")
        self.assets[drawable] = b"image"
        package = main / "java/dev/trywink"
        package.mkdir(parents=True)
        self.classes = {}
        for name in aar.NATIVE_CLASSES:
            (package / f"{name}.kt").write_text(name)
            self.classes[f"dev/trywink/{name}.class"] = b"\xca\xfe\xba\xbe" + name.encode()
        self.assets["classes.jar"] = self.encoded(self.classes)
        self.publish(native=True)

    def test_development_version_tracks_consumer_without_allowing_other_changes(self):
        source = self.android / "development/build.gradle.kts"
        source.parent.mkdir(parents=True, exist_ok=True)
        template = b'val winkVersion = "VERSION-development"'
        rules = {"build.gradle.kts": hashlib.sha256(template).hexdigest()}
        with patch.object(aar, "PAIRED_RULES", rules), patch.object(aar, "dependency", return_value="1.2.3"):
            valid = template.replace(b"VERSION", b"1.2.3")
            source.write_bytes(valid)
            self.assertEqual(aar.check_sources(self.root), "1.2.3")
            for invalid in (template, valid.replace(b"1.2.3", b"1.2.2"), valid + valid, valid + b" extra"):
                source.write_bytes(invalid)
                with self.assertRaisesRegex(ValueError, "Unreviewed Android development build"):
                    aar.check_sources(self.root)

    def test_development_build_cannot_disappear_or_change_permissions(self):
        self.native()
        paired = self.folder.parent / (self.version + "-development")
        paired.mkdir()
        for args in ((self.archive, None), (None, self.archive)):
            with self.assertRaisesRegex(ValueError, "every native variant"):
                aar.check_native(self.root, *args)
        with self.assertRaisesRegex(ValueError, "Unreviewed Android development build"):
            aar.check_native(self.root)
        for name in aar.PAIRED_RULES:
            target = self.android / "development" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b"unexpected permissions")
        with self.assertRaisesRegex(ValueError, "Unreviewed Android development build"):
            aar.check_native(self.root)
        with patch.object(aar, "PAIRED_RULES", {}), patch.object(aar, "check_package"):
            assets = dict(self.assets)
            assets.pop("classes.jar")
            with patch.object(aar, "normalized", return_value=(assets, self.classes)):
                with self.assertRaisesRegex(ValueError, "Unreviewed permissions"):
                    aar.check_native(self.root)
                with patch.object(aar, "PAIRED_MANIFEST", hashlib.sha256(b"manifest").hexdigest()):
                    with self.assertRaisesRegex(ValueError, "Missing development class"):
                        aar.check_native(self.root)

    def test_development_metadata_has_no_browser_or_transitive_gson(self):
        self.native()
        model = aar.metadata(self.version + "-development", self.archive, b"data", True, True)
        api, runtime = (v["dependencies"] for v in model["variants"])
        self.assertEqual(["kotlin-stdlib"], [d["module"] for d in api])
        self.assertEqual(["wink-transfer-android", "bcprov-jdk18on", "gson", "kotlin-stdlib"], [d["module"] for d in runtime])
        self.assertEqual([{"group": "*", "module": "*"}], runtime[2]["excludes"])

    def test_native_rebuild_ignores_only_archive_packing(self):
        self.native()
        with tempfile.TemporaryDirectory() as external:
            rebuilt = Path(external) / "rebuilt.aar"
            entries = dict(reversed(list(self.assets.items())))
            entries["classes.jar"] = self.encoded(dict(reversed(list(self.classes.items()))), zipfile.ZIP_DEFLATED)
            rebuilt.write_bytes(self.encoded(entries, zipfile.ZIP_DEFLATED))
            self.assertNotEqual(self.archive.read_bytes(), rebuilt.read_bytes())
            aar.check_native(self.root, rebuilt)
            with self.assertRaisesRegex(ValueError, "outside"):
                aar.check_native(self.root, self.archive)
            for name, data in (("classes.jar", self.encoded({**self.classes, "dev/trywink/Wink.class": b"old"})),
                               ("AndroidManifest.xml", b"alternate"), ("unexpected", b"extra")):
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, "differs"):
                    rebuilt.write_bytes(self.encoded({**entries, name: data}))
                    aar.check_native(self.root, rebuilt)

    def test_native_package_does_not_accept_a_bridge_or_incomplete_classes(self):
        self.native()
        original = dict(self.assets)
        missing = dict(self.classes)
        del missing["dev/trywink/Wink.class"]
        for name, data in (
            ("assets/dev.trywink/Inter-Regular.ttf", b"stale"), ("assets/dev.trywink/index.html", b"bridge"),
            ("res/drawable/wink_mark.xml", b"old"), ("libs/extra.jar", b"unexpected"),
            ("classes.jar", self.encoded(missing)),
            ("classes.jar", self.encoded({**self.classes, "dev/trywink/Extra.class": b"\xca\xfe\xba\xbeandroid/webkit/WebView"})),
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.assets = {**original, name: data}
                self.publish(native=True)
                aar.check_native(self.root)

    def test_native_package_rejects_an_old_source_set_and_webkit_metadata(self):
        self.native()
        self.publish(native=False)
        with self.assertRaisesRegex(ValueError, "Gradle metadata"):
            aar.check_native(self.root)
        self.publish(native=True)
        (self.android / "wink/src/main/java/dev/trywink/Pairing.kt").write_text("Pairing")
        with self.assertRaisesRegex(ValueError, "Missing native class"):
            aar.check_native(self.root)

    def test_local_gradle_cache_is_not_an_alternate_build(self):
        cache = self.android / ".gradle"
        cache.mkdir()
        aar.check(self.root)
        cache.rmdir()
        cache.write_text("unexpected file")
        with self.assertRaisesRegex(ValueError, "alternate Gradle"):
            aar.check(self.root)
        cache.unlink()
        cache.symlink_to(self.folder, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "alternate Gradle"):
            aar.check(self.root)

    def test_exact_package(self):
        aar.check(self.root)

    def test_stale_assets_even_with_fresh_checksums(self):
        for name in sorted(self.assets):
            with self.subTest(name=name):
                original = self.assets[name]
                self.assets[name] = b"x" * len(original)
                self.publish()
                with self.assertRaisesRegex(ValueError, "Stale or empty"):
                    aar.check(self.root)
                self.assets[name] = original

    def test_inventory(self):
        del self.assets["assets/dev.trywink/LICENSE.md"]
        self.assets["assets/dev.trywink/unexpected.js"] = b"extra"
        self.publish()
        with self.assertRaisesRegex(ValueError, "inventory"):
            aar.check(self.root)

    def test_missing_package(self):
        self.archive.unlink()
        with self.assertRaisesRegex(ValueError, "Maven files"):
            aar.check(self.root)

    def test_different_dependency(self):
        original = self.example.read_text()
        for other in ('debugImplementation(files("other.aar"))', original + '\nimplementation(files("other.aar"))',
                      original.replace("0.1.0", "0.1.1"), original.replace("debugImplementation", "releaseImplementation")):
            with self.subTest(other=other), self.assertRaises(ValueError):
                self.example.write_text(other)
                aar.check(self.root)

    def test_substitute_repository(self):
        (self.android / "settings.gradle.kts").write_text('maven { url = uri("alternate") }')
        with self.assertRaisesRegex(ValueError, "Maven rules"):
            aar.check(self.root)

    def test_stale_pom(self):
        self.pom.write_text(self.pom.read_text().replace("aar", "jar"))
        with self.assertRaisesRegex(ValueError, "POM"):
            aar.check(self.root)

    def test_gradle_metadata(self):
        original = self.module.read_text()
        for index in range(2):
            for field in ("name", "url", "size", "sha256", "sha512", "md5", "sha1"):
                model = json.loads(original)
                model["variants"][index]["files"][0][field] = "other"
                self.module.write_text(json.dumps(model))
                with self.subTest(index=index, field=field), self.assertRaisesRegex(ValueError, "Gradle metadata"):
                    aar.check(self.root)
        for old in ("androidx.webkit", "kotlin-stdlib", "dev.trywink", "java-api"):
            self.module.write_text(original.replace(old, "other"))
            with self.subTest(old=old), self.assertRaisesRegex(ValueError, "Gradle metadata"):
                aar.check(self.root)


if __name__ == "__main__":
    unittest.main()
