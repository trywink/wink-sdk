"""Exercise the parity CLI against isolated Git histories, including uncommitted changes."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SDK = Path(__file__).resolve().parents[2]
OPTIONS = "ui/options.json"
CONTROLS = "ui/parity/controls.json"
FLOWS = "ui/parity/flows.json"
TARGETS = "ui/parity/targets.json"
SOURCE = "ios/Sources/Wink/Wink.swift"
SUITES = (
    "scripts/parity/browser.mjs", "scripts/parity/browser/visual.mjs", "scripts/parity/web-suite.mjs",
    "scripts/parity/android.mjs", "scripts/parity/engines.mjs", "scripts/parity/adapters.mjs",
)
FIXTURES = (
    OPTIONS, CONTROLS, FLOWS, TARGETS, "scripts/parity/gate.py", "scripts/parity/proof.py", *SUITES,
    "scripts/parity/contribute.py", "scripts/parity/equivalence.py", "scripts/parity/pixels.py", "scripts/parity/waveform.py",
    "scripts/parity/native.py", "scripts/parity/aar.py", "scripts/parity/test_native.py", "scripts/parity/test_aar.py",
    "Package.swift", "README.md", "scripts/parity/browser/package.json", "scripts/sealed-vectors/package.json",
    SOURCE, "ios/Sources/WinkLoader/include/WinkLoader.h", "ios/Sources/WinkProtocol/DeviceConfig.swift", "ios/Sources/WinkSealed/Base32.swift",
    "web/packages/web/index.mjs", "web/packages/vite/index.mjs", "web/packages/next/index.mjs",
    "web/examples/html/index.html", "web/examples/vite/index.html", "web/examples/next-app/app/layout.jsx",
    "web/examples/next-pages/pages/index.jsx",
)
# These adapters live on separate branches. No checkout or runtime is needed to exercise their discovery.
ADAPTERS = {
    "android": ("android/wink/src/main/java/dev/trywink/Wink.kt", "android/test/bridge.mjs"),
    "unity": ("unity/Runtime/Wink.cs", "unity/Tests~/integration.mjs"),
    "unreal": ("unreal/Wink/Wink.uplugin", "unreal/Tests/integration.mjs"),
}

COMPANIONS = {
    "android": "android/wink/src/main/java/dev/trywink/AppPage.kt",
    "unity": "unity/Runtime/Companion.cs",
    "unreal": "unreal/Wink/Source/Wink/Private/WinkWindow.cpp",
}
ENGINE_BRIDGE = {
    "ios/Sources/Wink/Engine/EngineClient.swift", "ios/Sources/Wink/Engine/WinkVideo.swift",
    "ios/Sources/Wink/Engine/WinkVoice.swift", "ios/Sources/Wink/Engine/EngineViewer.swift",
    *("scripts/engine-client/" + name for name in (
        "build.sh", "check-abi.sh", "glyph-test.c", "Package.template", "WinkClient.h", "WinkVideo.h", "WinkVoice.h", "Loopback.swift.inc", "exports.txt",
    )),
}
NATIVE = {
    "android": (
        *("android/wink/src/main/java/dev/trywink/" + name + ".kt" for name in
          ("Overlay", "WinkInitProvider", "WinkStartup", "AppCapture", "NativeStyle", "DraftCounter")),
        *("android/development/" + name for name in (
            "build.gradle.kts", "settings.gradle.kts", "gradle.properties",
            "src/main/AndroidManifest.xml", "src/debug/AndroidManifest.xml",
            "src/test/java/dev/trywink/client/RelayOriginTest.kt",
            "src/test/java/dev/trywink/client/DeviceSnapshotTest.kt",
        )),
        *("android/development/src/client/java/dev/trywink/" + name + ".kt" for name in (
            "LinkAgreement", "LinkRelay", "WinkInitProvider", "WinkStateStore",
            "client/DeviceClient", "client/DeviceJournal", "client/InboxLog", "client/MediaUpload",
            "client/RelayOrigin", "client/SealedSession", "client/WinkDevelopment",
        )),
        "android/wink/build.gradle.kts", "android/wink/src/main/AndroidManifest.xml",
        "android/settings.gradle.kts", "android/gradle.properties",
        "android/wink/src/test/java/dev/trywink/WinkStartupTest.kt",
        "android/example/src/androidTest/java/dev/trywink/example/OverlayTest.kt",
        "android/test/test_manifest.py", "android/test/verify-apks.py",
        *("android/maven/dev/trywink/wink/0.1.0-development/wink-0.1.0-development." + ext for ext in ("aar", "pom", "module")),
        *("android/maven/dev/trywink/wink/0.1.0/wink-0.1.0." + ext for ext in ("aar", "pom", "module")),
    ),
    "unity": (
        "unity/Runtime/AttachmentViewer.cs", "unity/Runtime/WinkWebAssets.cs", "unity/Tests~/WebGL.mjs",
        "scripts/engine-client/webgl/WinkUnityClient.jspre.meta",
        *("scripts/engine-client/webgl/" + name + ".mjs" for name in
          ("build", "package", "entry", "client", "events", "preview", "media", "client.test", "test")),
        *ENGINE_BRIDGE, "unity/Runtime/NativeClient.cs", "unity/Runtime/Connections.cs",
        *("unity/Runtime/" + name + ".cs" for name in ("Art", "Bar", "Draft", "PointerShield", "TextBalance")),
        "unity/Runtime/TryWink.Unity.asmdef", "unity/package.json", "unity/Tests~/Local.csproj",
        "unity/Tests~/Local.cs", "unity/Tests~/InputCases.cs", "unity/Tests~/Underlay.cs",
    ),
    "unreal": (
        *ENGINE_BRIDGE, "unreal/Wink/Source/Wink/Private/WinkClient.h",
        *("unreal/Wink/Source/Wink/Private/" + name for name in
          ("WinkModule.cpp", "SWinkDock.cpp", "SWinkDock.h", "WinkPlacement.h", "WinkDraft.h")),
        "unreal/Wink/Source/Wink/Wink.Build.cs", "unreal/Tests/Rules.csproj", "unreal/Tests/Rules.cs", "unreal/Tests/native.cpp",
    ),
}


class GateTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name) / "sdk"
        self.root.mkdir()
        self.environment = {
            "PATH": os.environ["PATH"], "HOME": scratch.name, "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull, "GIT_ALLOW_PROTOCOL": "", "GIT_TERMINAL_PROMPT": "0",
        }
        self.git("init", "--quiet")
        for name in FIXTURES:
            path = SDK / name
            self.assertEqual(path.resolve(), path)
            self.write(name, path.read_bytes())
        self.base = self.commit()

    def git(self, *args):
        return subprocess.run(
            ["git", *args], cwd=self.root, env=self.environment, check=True, capture_output=True, text=True, timeout=15,
        ).stdout.strip()

    def commit(self):
        self.git("add", "-A")
        self.git("-c", "user.name=Parity", "-c", "user.email=parity@example.invalid", "commit", "-qm", "Fixture")
        return self.git("rev-parse", "HEAD")

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def document(self, name):
        return json.loads((self.root / name).read_bytes())

    def stage(self, name, document):
        self.write(name, json.dumps(document).encode())
        self.git("add", "--", name)

    def gate(self, *args):
        return subprocess.run(
            [sys.executable, "-I", "-B", "scripts/parity/gate.py", *args],
            cwd=self.root, env=self.environment, capture_output=True, text=True, timeout=15,
        )

    def plan(self, *flags):
        result = self.gate("plan", "--base", self.base, *flags)
        self.assertEqual(result.returncode, 0, result.stderr)
        plan = json.loads(result.stdout)
        self.assertEqual(set(plan), {"version", "source", "targets", "cases", "native"})
        self.assertIs(type(plan["version"]), int)
        self.assertEqual(plan["version"], 8)
        self.assertRegex(plan["source"], r"^[0-9a-f]{64}$")
        return plan

    def rejected(self, *flags, command="plan"):
        result = self.gate(command, "--base", self.base, *flags)
        self.assertGreater(result.returncode, 0, result.stdout[:200])
        self.assertNotIn("Traceback", result.stderr)
        self.assertNotIn("usage:", result.stderr)
        return result.stderr

    def reject_change(self, name, document):
        self.stage(name, document)
        try:
            self.rejected()
        finally:
            self.git("restore", "--source", self.base, "--staged", "--worktree", "--", name)

    def assert_targets(self, plan, adapters=()):
        targets = [target for row in self.document(TARGETS) if row["required"] or row["id"] in adapters for target in row["targets"]]
        self.assertCountEqual(plan["targets"], targets)
        self.assertEqual(len(plan["targets"]), len(set(plan["targets"])))
        runners = self.gate("runners", "--base", self.base)
        self.assertEqual(runners.returncode, 0, runners.stderr)
        self.assertCountEqual(runners.stdout.splitlines(), adapters)

    def test_plan_covers_every_control_and_flow_once_without_approving_absent_adapters(self):
        plan = self.plan()
        self.assert_targets(plan)
        for example in ("html", "vite", "next-app", "next-pages"):
            for browser in ("ios-safari", "android-chrome"):
                self.assertIn(f"{example}-{browser}", plan["targets"])
        controls = ["control." + item["id"] for item in self.document(OPTIONS)["options"]]
        flows = [item["id"] for item in self.document(FLOWS)]
        self.assertCountEqual(plan["cases"], controls + flows)
        self.assertEqual(len(plan["cases"]), len(set(plan["cases"])))
        self.rejected("--all")
        self.assertIn("missing integration", self.rejected(command="verify"))

    def test_first_bootstrap_cannot_drop_the_counter_from_both_inventories(self):
        old = self.base
        self.git("rm", "-rq", "--", "ui")
        self.base = self.commit()
        self.git("restore", "--source", old, "--staged", "--worktree", "--", "ui")
        options = self.document(OPTIONS)
        options["options"] = [row for row in options["options"] if row["id"] != "characters-remaining"]
        self.stage(OPTIONS, options)
        self.stage(CONTROLS, [row for row in self.document(CONTROLS) if row["id"] != "control.characters-remaining"])
        self.assertIn("missing measured composer counter", self.rejected())

    def test_first_bootstrap_cannot_omit_a_measured_flow(self):
        # Even the first candidate must supply every measurement, before a trusted case list exists.
        previous = self.base
        self.git("rm", "-rq", "--", "ui/parity")
        self.base = self.commit()
        self.git("restore", "--source", previous, "--staged", "--worktree", "--", "ui/parity")
        flows = self.document(FLOWS)
        for scenario in (
            "mark-anchor", "capture-return", "capture-scope", "reverse-crop", "gesture-ownership", "picker-interruption",
            "composer-fit", "history-position", "answer-replay", "preview-colour", "preview-lifetime",
            "inbox-compact", "inbox-regular", "inbox-hidpi", "inbox-3x",
            "voice-signal", "optional-narration", "transfer-limits", "follow-up-buttons",
        ):
            case = "flow.visual-" + scenario
            with self.subTest(case=case):
                self.stage(FLOWS, [row for row in flows if row["id"] != case])
                self.assertIn("missing measured gesture", self.rejected())

    def test_plan_requires_a_resolvable_base(self):
        for args in ((), ("--base", "missing-ref"), ("--base", "--help")):
            with self.subTest(args=args):
                result = self.gate("plan", *args)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("Traceback", result.stderr)

    def test_initial_contract_can_be_added_to_a_base_with_only_options(self):
        candidate = self.base
        self.git("rm", "-rq", "--", "ui/parity")
        self.base = self.commit()
        self.git("restore", "--source", candidate, "--staged", "--worktree", "--", "ui/parity")
        staged = self.plan()
        self.commit()
        self.assertEqual(self.plan(), staged)

    def test_unstaged_changes_cannot_describe_the_candidate(self):
        original = self.plan()
        self.write(SOURCE, b"// modified\n")
        self.rejected()
        self.git("add", "--", SOURCE)
        changed = self.plan()
        self.assertNotEqual(original["source"], changed["source"])
        self.write(SOURCE, b"// modified again\n")
        self.rejected()
        self.git("restore", "--", SOURCE)
        self.assertEqual(self.plan(), changed)
        self.write("ios/Sources/Wink/New.swift", b"// untracked\n")
        self.rejected()

    def test_fingerprint_binds_path_and_mode_but_excludes_only_the_review_pair(self):
        original = self.plan()
        renamed = "ios/Sources/Wink/Renamed.swift"
        self.git("mv", SOURCE, renamed)
        moved = self.plan()
        self.assertNotEqual(original["source"], moved["source"])
        (self.root / renamed).chmod(0o755)
        self.git("add", "--", renamed)
        executable = self.plan()
        self.assertNotEqual(moved["source"], executable["source"])
        for name in ("review.json", "review.json.sig"):
            self.write("ui/parity/evidence/" + name, b"fixture")
        self.git("add", "ui/parity/evidence")
        self.assertIn("outside the checkout", self.rejected())
        self.rejected(command="verify")
        self.write("ui/parity/evidence/unreviewed.txt", b"fixture")
        self.git("add", "ui/parity/evidence")
        self.rejected()

    def test_duplicate_keys_are_rejected_even_when_the_last_value_matches(self):
        for name in (OPTIONS, CONTROLS, FLOWS, TARGETS):
            with self.subTest(name=name):
                original = (self.root / name).read_bytes()
                ambiguous = original.replace(b'"id":', br'"\u0069d": "hidden", "id":', 1)
                self.assertNotEqual(ambiguous, original)
                self.write(name, ambiguous)
                self.git("add", "--", name)
                self.rejected()
                self.git("restore", "--staged", "--worktree", "--", name)

    def test_non_json_numbers_are_rejected_even_outside_the_cases(self):
        options = self.document(OPTIONS)
        options["about"] = float("nan")
        self.reject_change(OPTIONS, options)

    def test_duplicate_and_missing_records(self):
        for name in (OPTIONS, CONTROLS, FLOWS, TARGETS):
            for operation in ("duplicate", "delete", "missing-id"):
                with self.subTest(name=name, operation=operation):
                    document = self.document(name)
                    rows = document["options"] if name == OPTIONS else document
                    if operation == "duplicate":
                        rows.append(rows[0])
                    elif operation == "delete":
                        rows.pop()
                    else:
                        del rows[0]["id"]
                    self.reject_change(name, document)

    def test_existing_cases_and_options_cannot_be_redefined(self):
        for name, fields in ((OPTIONS, ("what",)), (CONTROLS, ("action", "expect")), (FLOWS, ("action", "expect"))):
            for field in fields:
                with self.subTest(name=name, field=field):
                    document = self.document(name)
                    rows = document["options"] if name == OPTIONS else document
                    rows[0][field] = "A different but otherwise valid test instruction."
                    self.reject_change(name, document)

    def test_removing_an_option_and_its_test_together_still_shrinks_the_base(self):
        options = self.document(OPTIONS)
        removed = options["options"].pop()
        self.stage(OPTIONS, options)
        self.stage(CONTROLS, [row for row in self.document(CONTROLS) if row["id"] != "control." + removed["id"]])
        self.rejected()

    def test_new_options_and_controls_must_match_in_both_directions(self):
        options = self.document(OPTIONS)
        options["options"].append({"id": "fixture", "what": "Open the fixture screen"})
        self.stage(OPTIONS, options)
        self.rejected()
        controls = self.document(CONTROLS)
        controls.append({"id": "control.fixture", "action": "Choose the fixture button.", "expect": "The fixture screen appears."})
        self.stage(CONTROLS, controls)
        self.assertIn("control.fixture", self.plan()["cases"])
        self.git("restore", "--staged", "--worktree", "--", OPTIONS)
        self.rejected()

    def test_new_flows_require_both_instructions_and_an_observable_result(self):
        flows = self.document(FLOWS)
        flow = {"id": "flow.fixture", "action": "Restart the test app.", "expect": "A single button appears."}
        for field in ("action", "expect"):
            with self.subTest(field=field):
                self.reject_change(FLOWS, flows + [{key: value for key, value in flow.items() if key != field}])
                self.reject_change(FLOWS, flows + [{**flow, field: "   "}])
                self.reject_change(FLOWS, flows + [{**flow, field: "\u200b"}])
        self.reject_change(FLOWS, flows + [{**flow, "skip": True}])
        self.reject_change(FLOWS, flows + [{**flow, "id": "control.fixture"}])
        self.stage(FLOWS, flows + [flow])
        self.assertIn(flow["id"], self.plan()["cases"])

    def test_new_control_and_option_require_visible_text(self):
        options = self.document(OPTIONS)
        controls = self.document(CONTROLS)
        option = {"id": "fixture", "what": "Open the fixture screen"}
        control = {"id": "control.fixture", "action": "Choose the fixture button.", "expect": "The fixture screen appears."}
        for field in ("what", "action", "expect"):
            with self.subTest(field=field):
                changed = {field: "\u200b"}
                entry = {**option, **changed} if field == "what" else option
                case = {**control, **changed} if field != "what" else control
                self.stage(OPTIONS, {**options, "options": options["options"] + [entry]})
                self.stage(CONTROLS, controls + [case])
                self.rejected()

    def test_target_variants_can_grow_but_never_collide_or_disappear(self):
        for change in ("duplicate", "collision", "delete", "downgrade", "duplicate-root"):
            with self.subTest(change=change):
                targets = self.document(TARGETS)
                families = {row["id"]: row for row in targets}
                apple, web = families["apple"], families["web"]
                if change == "duplicate":
                    apple["targets"].append(apple["targets"][0])
                elif change == "collision":
                    apple["targets"].append(web["targets"][0])
                elif change == "delete":
                    apple["targets"].pop()
                elif change == "downgrade":
                    apple["required"] = False
                else:
                    apple["roots"].append(web["roots"][0])
                self.reject_change(TARGETS, targets)
        targets = self.document(TARGETS)
        next(row for row in targets if row["id"] == "apple")["targets"].append("ios-fixture")
        self.stage(TARGETS, targets)
        self.assertIn("ios-fixture", self.plan()["targets"])

    def test_bootstrap_preserves_the_reference_and_reserved_families(self):
        old = self.base
        self.git("rm", "-q", "--", TARGETS)
        self.base = self.commit()
        self.git("restore", "--source", old, "--staged", "--worktree", "--", TARGETS)
        registry = self.document(TARGETS)
        for omitted in ADAPTERS:
            with self.subTest(omitted=omitted):
                self.stage(TARGETS, [row for row in registry if row["id"] != omitted])
                self.assertIn("missing family", self.rejected())
        apple = next(row for row in registry if row["id"] == "apple")
        apple["targets"].remove("ios-phone")
        next(row for row in registry if row["id"] == "web")["targets"].append("ios-phone")
        self.stage(TARGETS, registry)
        self.assertIn("ios-phone", self.rejected())

    def test_bootstrap_cannot_hide_new_integrations_in_builtin_suites(self):
        old = self.base
        self.git("rm", "-q", "--", TARGETS)
        self.base = self.commit()
        for family, parent in (("web", "web/examples"), ("apple", "ios/Sources"), ("web", "ios/Sources"),
                               ("apple", "web/packages"), ("android", "ios/Sources")):
            with self.subTest(family=family, parent=parent):
                self.git("restore", "--source", old, "--staged", "--worktree", "--", TARGETS)
                root = parent + "/new-client"
                self.write(root + "/entry.js", b"// fixture")
                self.git("add", "--", root)
                registry = self.document(TARGETS)
                row = next(item for item in registry if item["id"] == family)
                if family in ADAPTERS:
                    row["roots"].clear()
                row["roots"].append(root)
                self.stage(TARGETS, registry)
                self.assertIn("root", self.rejected())
                self.git("restore", "--staged", "--worktree", "--", root)

    def test_new_suite_inherits_the_full_matrix_and_cannot_regress_an_existing_suite(self):
        for family, files in ADAPTERS.items():
            for path in (*files, COMPANIONS[family]):
                self.write(path, b"fixture")
        self.base = self.commit()
        before = self.plan("--all")
        root = "web/examples/another-client"
        family = {"id": "another-client", "roots": [root], "targets": ["another-host"], "required": True}
        self.write(root + "/index.html", b"<main>fixture</main>")
        self.write("scripts/parity/another-client.mjs", b"// fixture suite")
        self.stage(TARGETS, self.document(TARGETS) + [family])
        added = self.commit()
        after = self.plan("--all")
        self.assertEqual(after["cases"], before["cases"])
        self.assertCountEqual(after["targets"], before["targets"] + family["targets"])
        self.assert_targets(after, [*ADAPTERS, family["id"]])
        self.assertIn("missing external runtime evidence plan", self.rejected(command="verify"))
        self.assertNotEqual(before["source"], after["source"])
        self.base = added
        registry = self.document(TARGETS)
        next(row for row in registry if row["id"] == "web")["targets"].pop()
        self.reject_change(TARGETS, registry)
        self.reject_change(FLOWS, self.document(FLOWS)[1:])
        self.reject_change(TARGETS, [row for row in self.document(TARGETS) if row["id"] != family["id"]])

    def test_apple_move_preserves_the_base_modules_only_in_the_new_layout(self):
        targets = self.document(TARGETS)
        apple = next(row for row in targets if row["id"] == "apple")
        apple["roots"] = [root.removeprefix("ios/") for root in apple["roots"]]
        self.git("mv", "ios/Sources", "Sources")
        self.write("Tests/Fixture.swift", b"// fixture\n")
        self.stage(TARGETS, targets)
        self.base = self.commit()
        self.rejected()
        self.git("restore", "--source", "HEAD^", "--staged", "--worktree", "--", ".")
        self.assert_targets(self.plan())
        self.git("rm", "-f", SOURCE)
        self.rejected()

    def test_unknown_roots_require_registration_and_a_suite(self):
        for prefix in ("", "ios/", "ios/Sources/", "web/", "web/packages/", "web/examples/"):
            with self.subTest(prefix=prefix):
                name = prefix + "new-adapter/entry.js"
                self.write(name, b"// new adapter\n")
                self.git("add", "--", name)
                self.rejected()
                self.git("restore", "--staged", "--worktree", "--", name)
        self.write("new-adapter/entry.js", b"// new adapter\n")
        self.git("add", "new-adapter")
        targets = self.document(TARGETS)
        targets.append({"id": "new-adapter", "roots": ["new-adapter"], "targets": ["new-app"], "required": True})
        self.reject_change(TARGETS, targets)
        self.write("scripts/parity/new-adapter.mjs", b"// fixture suite\n")
        self.git("add", "scripts/parity/new-adapter.mjs")
        self.stage(TARGETS, targets)
        self.assert_targets(self.plan(), ["new-adapter"])
        self.assertEqual(self.plan()["native"]["new-app"], "host-native")

    def test_root_sources_and_scripts_cannot_bypass_registration(self):
        script = b"#!/usr/bin/env python3\nprint('fixture')\n"
        for name, source in (("wink-flutter.dart", b"class Wink {}\n"), ("wink-launch.py", script), ("wink-launch", script)):
            with self.subTest(name=name):
                self.write(name, source)
                self.git("add", "--", name)
                try:
                    self.rejected()
                finally:
                    self.git("restore", "--staged", "--worktree", "--", name)

    def test_support_folders_cannot_hide_new_packages(self):
        for folder in ("ui/flutter", "scripts/flutter", "ios/Tests/flutter"):
            for include_source in (False, True):
                with self.subTest(folder=folder, include_source=include_source):
                    self.write(folder + "/pubspec.yaml", b"name: wink_flutter\n")
                    if include_source:
                        self.write(folder + "/lib/wink.dart", b"class Wink {}\n")
                    self.git("add", "--", folder)
                    try:
                        self.rejected()
                    finally:
                        self.git("restore", "--staged", "--worktree", "--", folder)

    def test_new_families_require_a_root_and_cannot_opt_out(self):
        self.write("scripts/parity/flutter.mjs", b"// fixture suite\n")
        self.git("add", "scripts/parity/flutter.mjs")
        family = {"id": "flutter", "roots": ["flutter"], "targets": ["flutter-debug"], "required": False}
        targets = self.document(TARGETS)
        self.reject_change(TARGETS, targets + [family])
        self.reject_change(TARGETS, targets + [{**family, "required": True}])
        self.write("flutter/lib/wink.dart", b"class Wink {}\n")
        self.git("add", "flutter")
        self.reject_change(TARGETS, targets + [family])
        self.stage(TARGETS, targets + [{**family, "required": True}])
        self.assert_targets(self.plan(), ["flutter"])

    def test_existing_families_cannot_absorb_new_roots(self):
        for family, parent in (("apple", "ios/Sources"), ("web", "web/packages"), ("web", "web/examples")):
            with self.subTest(parent=parent):
                root = parent + "/new-adapter"
                self.write(root + "/entry.js", b"// new adapter\n")
                self.git("add", "--", root)
                targets = self.document(TARGETS)
                existing = next(row for row in targets if row["id"] == family)
                existing["roots"].append(root)
                existing["targets"].append("new-app")
                self.reject_change(TARGETS, targets)
                self.git("restore", "--staged", "--worktree", "--", root)

    def test_symlinks_cannot_supply_sources_or_contracts(self):
        for name in (SOURCE, CONTROLS):
            with self.subTest(name=name):
                path = self.root / name
                real = path.rename(path.with_suffix(".original"))
                path.symlink_to(real.name)
                self.git("add", "-A")
                self.rejected()
                self.git("restore", "--staged", "--worktree", "--", name, str(real.relative_to(self.root)))

    def test_gitlinks_cannot_hide_sources(self):
        name = "ios/Sources/Wink/External"
        (self.root / name).mkdir()
        self.git("update-index", "--add", "--cacheinfo", f"160000,{self.base},{name}")
        self.rejected()

    def test_required_roots_and_suites_cannot_disappear(self):
        for name in (SOURCE, "web/examples/html/index.html", "web/packages/next/index.mjs", *SUITES, OPTIONS, CONTROLS, FLOWS, TARGETS):
            with self.subTest(name=name):
                self.git("rm", "-q", "--", name)
                self.rejected()
                self.git("restore", "--staged", "--worktree", "--", name)

    def native_fixture(self, family):
        for path in [ADAPTERS[family][0], *NATIVE[family]]:
            self.write(path, b"native test fixture")
        if family == "android":
            self.write("android/example/build.gradle.kts", b'debugImplementation("dev.trywink:wink:0.1.0")')
        if family in ("unity", "unreal"):
            from test_native import binding_fixture
            for path, contents in binding_fixture().items():
                if path.startswith((family + "/", "scripts/engine-client/")):
                    self.write(path, contents.encode())
        self.git("add", family)
        if family in ("unity", "unreal"):
            folder = "unity/Fonts" if family == "unity" else "unreal/Wink/Resources/Fonts"
            for font in ("Inter-Regular", "Inter-Medium", "Inter-SemiBold", "SpaceGrotesk-Bold"):
                for root in ("ios/Sources/Wink/Fonts", folder):
                    self.write(f"{root}/{font}.ttf", font.encode())
            self.git("add", "ios/Sources/Wink/Fonts", folder)
            self.git("add", *sorted(ENGINE_BRIDGE))
            if family == "unity":
                self.git("add", "scripts/engine-client/webgl")

    def test_native_scan_includes_swift_bridge_and_new_family(self):
        self.native_fixture("unity")
        family = dict(id="fixture", roots=["fixture"], targets=["fixture-host"], required=True)
        self.stage(TARGETS, self.document(TARGETS) + [family])
        self.write("fixture/View.kt", b"package dev.fixture")
        self.write("scripts/parity/fixture.mjs", b"// test")
        self.git("add", "fixture", "scripts/parity/fixture.mjs")
        self.base = self.commit()
        self.assertEqual(self.gate("native", "--base", self.base).returncode, 0)
        for path, contents in (("fixture/View.kt", b"import android.webkit.WebView"),
                               ("ios/Sources/Wink/Engine/EngineClient.swift", b"import WebKit\nlet view = WKWebView()")):
            with self.subTest(path=path):
                self.write(path, contents)
                self.git("add", path)
                self.assertIn(path, self.rejected(command="native"))
                self.git("restore", "--staged", "--worktree", "--", path)

    def test_native_engine_requires_every_packed_font_and_matching_content(self):
        for family in ("unity", "unreal"):
            self.native_fixture(family)
        self.base = self.commit()
        for folder in ("unity/Fonts", "unreal/Wink/Resources/Fonts", "ios/Sources/Wink/Fonts"):
            with self.subTest(folder=folder):
                font = folder + "/SpaceGrotesk-Bold.ttf"
                self.git("rm", "-q", "--", font)
                self.assertIn("SpaceGrotesk-Bold.ttf", self.rejected(command="native"))
                self.write(font, b"wrong")
                self.git("add", font)
                self.assertIn("SpaceGrotesk-Bold.ttf", self.rejected(command="native"))
                self.git("restore", "--staged", "--worktree", "--", font)

    def test_native_engine_cannot_omit_the_shared_client(self):
        for family in ADAPTERS:
            self.native_fixture(family)
        self.plan("--all")
        for path in sorted(ENGINE_BRIDGE):
            self.git("rm", "-f", path)
            self.assertIn(path, self.rejected())
            self.write(path, b"native test fixture")
            self.git("add", path)

    def test_native_suites_do_not_require_browser_adapters_or_certify_runtime(self):
        for family in ADAPTERS:
            self.native_fixture(family)
        plan = self.plan("--all")
        self.assert_targets(plan, list(ADAPTERS))
        for target in ("android-webview", "android-phone", "android-tablet"):
            self.assertEqual(plan["native"][target], "android-native")
        self.assertIn("missing external runtime evidence plan", self.rejected(command="verify"))
        self.base = self.commit()
        for name in (
            "scripts/parity/native.py", "scripts/parity/aar.py", "scripts/parity/test_native.py", "android/test/test_manifest.py",
            "android/example/src/androidTest/java/dev/trywink/example/OverlayTest.kt",
            "android/maven/dev/trywink/wink/0.1.0-development/wink-0.1.0-development.aar",
            "android/development/src/client/java/dev/trywink/LinkRelay.kt",
            "android/maven/dev/trywink/wink/0.1.0/wink-0.1.0.aar", "unity/Tests~/Local.csproj", "unity/Runtime/Draft.cs",
            "unity/Tests~/InputCases.cs", "unreal/Tests/native.cpp", "unreal/Tests/Rules.cs", "unreal/Wink/Source/Wink/Wink.Build.cs",
        ):
            with self.subTest(removed=name):
                self.git("rm", "-q", "--", name)
                self.assertIn(name, self.rejected())
                self.git("restore", "--staged", "--worktree", "--", name)
        self.write("unity/Tests~/Local.cs", b"  \n")
        self.git("add", "unity")
        self.assertIn("unity/Tests~/Local.cs", self.rejected())

    def test_further_native_regressions_cannot_disappear_or_turn_into_empty_files(self):
        for family in ADAPTERS:
            self.native_fixture(family)
        additions = ("android/wink/src/test/java/dev/trywink/AnotherTest.kt", "unity/Tests~/Another.cs", "unreal/Tests/Another.cpp")
        for path in additions:
            self.write(path, b"native regression")
        self.base = self.commit()
        self.plan("--all")
        for path in additions:
            with self.subTest(path=path):
                self.git("rm", "-q", "--", path)
                self.assertIn(path, self.rejected())
                self.write(path, b" ")
                self.git("add", path)
                self.assertIn(path, self.rejected())
                self.git("restore", "--staged", "--worktree", "--", path)

    def test_verify_requires_fresh_external_plan_and_full_review(self):
        for family in ADAPTERS:
            self.native_fixture(family)
        expected = self.plan("--all")
        plan = self.root.parent / "plan.json"
        plan.write_text(json.dumps(dict(expected, source="ab" * 32)))
        self.assertIn("complete candidate matrix", self.rejected("--plan", str(plan), command="verify"))
        plan.write_text(json.dumps(expected))
        self.assertIn("review.json", self.rejected("--plan", str(plan), command="verify"))
        (self.root.parent / "review.json").write_text("{}")
        self.assertIn("QA review", self.rejected("--plan", str(plan), command="verify"))
        self.assertIn("only to verify", self.rejected("--plan", str(plan)))

    def test_trusted_verifier_does_not_import_or_execute_candidate_helpers(self):
        for family in ADAPTERS:
            self.native_fixture(family)
        trusted = self.root.parent / "trusted"
        trusted.mkdir()
        for file in ("gate.py", "proof.py", "contribute.py", "pixels.py", "equivalence.py", "waveform.py"):
            (trusted / file).write_bytes((SDK / "scripts/parity" / file).read_bytes())
        for file in ("gate.py", "proof.py", "native.py", "aar.py", "contribute.py", "pixels.py", "equivalence.py", "waveform.py"):
            self.write("scripts/parity/" + file, b'raise RuntimeError("candidate executed")')
        self.git("add", "scripts/parity")
        for command in ("plan", "native", "verify"):
            result = subprocess.run(
                [sys.executable, "-I", "-B", str(trusted / "gate.py"), command, "--base", self.base, "--all"],
                cwd=self.root, env=self.environment, capture_output=True, text=True, timeout=15,
            )
            if command == "verify":
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("missing external runtime evidence plan", result.stderr)
            else:
                self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn("candidate executed", result.stderr)

    def test_native_sdk_cannot_revert_to_a_companion_or_have_both_routes(self):
        for family in ADAPTERS:
            self.native_fixture(family)
        self.base = self.commit()
        for family, (_, suite) in ADAPTERS.items():
            with self.subTest(family=family):
                self.write(suite, b"historical regression")
                self.git("add", family)
                self.plan("--all")
                self.write(COMPANIONS[family], b"old runtime")
                self.git("add", family)
                self.rejected()
                removed = sorted(set(NATIVE[family]) - ENGINE_BRIDGE)
                self.git("rm", "-q", "--", *removed)
                self.rejected()
                self.git("restore", "--staged", "--worktree", "--", family, *removed)

    def test_native_blob_reads_preserve_boundaries_and_reject_line_breaks(self):
        self.native_fixture("android")
        root = "android/development/src/client/java/dev/trywink/"
        first, second = root + "A file.kt", root + "Z ü.kt"
        self.write(first, b"//" + b"x" * 131072 + b"\n\n")
        self.write(second, b"// ordinary comment")
        self.git("add", "android")
        self.assertEqual(self.gate("native", "--base", self.base).returncode, 0)
        self.write(second, b"// next blob\nimport android.webkit.WebView")
        self.git("add", second)
        self.assertIn(second, self.rejected(command="native"))
        self.write(second, b"// ordinary comment")
        self.write(root + "Line\nbreak.kt", b"// not a second Git request")
        self.git("add", "android")
        self.assertIn("unsupported index path", self.rejected(command="native"))

    def test_native_scan_is_separate_from_browser_regressions_and_runtime_approval(self):
        self.rejected(command="native")
        for family in ADAPTERS:
            self.native_fixture(family)
            self.assertEqual(self.gate("native", "--base", self.base).returncode, 0)
            if family != "unreal":
                self.rejected("--all", command="native")
        self.assertEqual(self.gate("native", "--base", self.base, "--all").returncode, 0)
        self.rejected(command="verify")
        self.base = self.commit()
        for path, code in (
            ("android/development/src/client/java/dev/trywink/LinkRelay.kt", b"import android.webkit.WebView"),
            ("android/wink/src/main/java/dev/trywink/Overlay.kt", b"import android.webkit.WebView"),
            ("android/wink/src/debug/java/dev/trywink/Extra.kt", b"import android.webkit.WebView"),
            ("android/wink/build.gradle.kts", b'implementation("androidx.webkit:webkit:1.18.0")'),
            ("unity/Plugins/WebGL/Other.jslib", b"unreviewed plugin"),
            ("unity/Plugins/WebGL/Injected.jspre", b"unreviewed prelude"),
            ("scripts/engine-client/webgl/client.mjs", b"new WebView()"),
            ("unity/Runtime/Window.cs", b"Process.Start(window)"),
            ("unity/Editor/Player.cs", b'new ProcessStartInfo("node")'),
            ("unreal/Wink/Source/Window.cpp", b"FPlatformProcess::CreateProc()"),
            ("unreal/Wink/Content/index.html", b"<script>"),
        ):
            with self.subTest(path=path):
                self.write(path, code)
                self.git("add", path)
                self.assertIn(path, self.rejected(command="native"))
                self.git("restore", "--staged", "--worktree", "--", path)
        self.write("android/example/src/main/Host.kt", b"import android.webkit.WebView")
        self.git("add", "android/example/src/main/Host.kt")
        self.assertEqual(self.gate("native", "--base", self.base, "--all").returncode, 0)

    def test_optional_adapters_become_mandatory_as_soon_as_present(self):
        active = []
        for adapter, (source, suite) in ADAPTERS.items():
            with self.subTest(adapter=adapter):
                self.write(source, b"fixture")
                self.git("add", "--", source)
                self.rejected()
                self.write(suite, b"fixture")
                self.git("add", "--", suite)
                self.rejected()
                self.write(COMPANIONS[adapter], b"old runtime")
                self.git("add", "--", COMPANIONS[adapter])
                self.rejected(command="native")
                active.append(adapter)
                self.assert_targets(self.plan(), active)
        complete = self.plan("--all")
        self.assert_targets(complete, active)
        self.assertEqual(complete["native"], {
            "ios-phone": "apple-native", "ios-tablet": "apple-native", "mac-catalyst": "apple-native",
            "android-webview": "android-native", "android-phone": "android-native", "android-tablet": "android-native",
            "unity-editor": "unity-engine", "unity-mono": "unity-engine", "unity-webgl": "unity-engine",
            "unreal-pie": "unreal-slate", "unreal-game": "unreal-slate", "unreal-client": "unreal-slate",
        })
        self.base = self.commit()
        for adapter, (source, _) in ADAPTERS.items():
            for name in (source, adapter):
                with self.subTest(removed=name):
                    self.git("rm", "-qr", "--", name)
                    self.rejected()
                    self.git("restore", "--staged", "--worktree", "--", name)
