"""Adapter commands must run their named regressions and report no runtime approval."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import gate
import native


class NativeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_webgl_needs_bridge_and_delivery_results(self):
        bridge = ["PASS Unity WebGL bridge 42 imports"]
        passed = ["# pass 10", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0"]
        with patch.object(native.shutil, "which", return_value="/tools/node"):
            with patch.object(native, "isolated", side_effect=[bridge, passed]):
                native.webgl(self.root)
            for results in ([[], passed], [["PASS Unity WebGL bridge 41 imports"], passed],
                            [bridge, passed[1:]], [bridge, passed[:-1]], [bridge, ["# pass 9", *passed[1:]]]):
                with self.subTest(results=results), patch.object(native, "isolated", side_effect=results), self.assertRaises(ValueError):
                    native.webgl(self.root)

    @patch.object(native, "webgl", return_value=None)
    def test_unity_needs_the_expected_package_and_all_results(self, _webgl):
        package = self.root / "unity/package.json"
        package.parent.mkdir()
        package.write_text('{"name":"dev.trywink.unity"}')
        results = ["PASS " + case for case in native.UNITY_CASES]
        with patch.object(native, "dotnet", return_value=results):
            native.unity(self.root)
        for output in ([], results[1:], results + results, [result.replace("PASS", "SKIP") for result in results]):
            with self.subTest(output=output), patch.object(native, "dotnet", return_value=output), self.assertRaises(ValueError):
                native.unity(self.root)
        package.write_text('{"name":"other"}')
        with self.assertRaisesRegex(ValueError, "package"):
            native.unity(self.root)

    def test_unreal_needs_assertions_native_execution_and_rule_matrix(self):
        tests = self.root / "unreal/Tests/native.cpp"
        tests.parent.mkdir(parents=True)
        body = "assert(Place.Center()); assert(Draft.Add()); assert(Remaining());"
        for code in ("int main() {}", "#define NDEBUG\n" + body, body.replace("assert(Draft.", "check(Draft.")):
            tests.write_text(code)
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, "assertion"):
                native.unreal(self.root)
        tests.write_text(body)
        with patch.object(native, "isolated") as run, patch.object(native, "dotnet", return_value=[native.RULES]):
            native.unreal(self.root)
            self.assertEqual(run.call_count, 2)
            self.assertIn("-UNDEBUG", run.call_args_list[0].args)
            self.assertEqual(run.call_args_list[1].args[1], self.root / "native")
        with patch.object(native, "isolated"), patch.object(native, "dotnet", return_value=[]), self.assertRaises(ValueError):
            native.unreal(self.root)

    def test_android_needs_every_manifest_test(self):
        cases = ("test_components_are_independent", "test_debug_provider", "test_release")
        results = [case + " (ManifestTests) ... ok" for case in cases] + ["OK"]
        with patch.object(native.aar, "check_sources") as check, patch.object(native, "isolated", return_value=results):
            native.android(self.root)
            check.assert_called_once_with(self.root)
        for lines in ([], results[1:], results * 2, results[:-1] + ["OK (skipped=1)"]):
            with patch.object(native.aar, "check_sources"), patch.object(native, "isolated", return_value=lines):
                with self.assertRaises(ValueError):
                    native.android(self.root)

    def test_no_fallback_to_an_unsandboxed_process(self):
        with patch.object(native.sys, "platform", "linux"), patch.object(native.subprocess, "run") as run:
            with self.assertRaisesRegex(ValueError, "macOS"):
                native.isolated(self.root, "/bin/echo")
            run.assert_not_called()
        result = subprocess.CompletedProcess([], 3, stdout="")
        with patch.object(native.sys, "platform", "darwin"), patch.object(native.os, "geteuid", return_value=1000):
            with patch.object(native.subprocess, "run", return_value=result) as run, self.assertRaisesRegex(ValueError, "status 3"):
                native.isolated(self.root, "/bin/echo")
            self.assertEqual(run.call_args.args[0][0], "/usr/bin/sandbox-exec")
            self.assertIn("(deny network*)", native.PROFILE)
            self.assertEqual(run.call_args.kwargs["env"]["HOME"], str(self.root))
            self.assertNotIn("SSH_AUTH_SOCK", run.call_args.kwargs["env"])


def binding_fixture():
    names = sorted("wink_" + key for key in gate.ENGINE_API | gate.UNREAL_ONLY_API)
    files = {
        "scripts/engine-client/exports.txt": "".join("_" + name + "\n" for name in names),
        gate.SLATE + "WinkSession.h": "\n".join(f'decltype(&{name}) F{i} = nullptr; F{i} = reinterpret_cast<decltype(F{i})>(dlsym(Library, "{name}"));'
            for i, name in enumerate(names)),
        "unity/Runtime/VoiceRecording.cs": "// synthetic voice",
        "unity/Runtime/GameRecording.cs": "// synthetic video",
    }
    files[gate.WEBGL_BRIDGE] = "\n".join(
        f"wink_{name}: function (" + ", ".join(f"p{i}" for i in range(len(args) + args.count("l"))) + ") {}"
        for name, args in (gate.ENGINE_API | gate.WEBGL_ONLY_API).items())
    for name, arity in gate.WEBGL_PLAYBACK.items():
        files[gate.WEBGL_BRIDGE] += "\nwink_" + name + ": function (" + ", ".join(["p"] * arity) + ") {}"
    signatures = []
    for name, args in (gate.ENGINE_API | gate.WEBGL_ONLY_API).items():
        output = "void" if name in gate.VOID_API else "int"
        types = {"s": "string", "i": "int", "l": "long", "b": "byte[]", "o": "[Out] byte[]"}
        parameters = ", ".join(f"{types[t]} p{i}" for i, t in enumerate(args))
        signatures.append(f"[DllImport(Library)] private static extern {output} wink_{name}({parameters});")
    files["unity/Runtime/NativeClient.cs"] = "\n".join(signatures)
    for header in ("WinkClient.h", "WinkVideo.h", "WinkVoice.h"):
        files[gate.SLATE + header] = files["scripts/engine-client/" + header] = header
    return files


class EngineBindingTests(unittest.TestCase):
    def setUp(self):
        self.files = binding_fixture()

    def test_consumers_match_and_cannot_drop_or_change_a_binding(self):
        for family in ("unity", "unreal"):
            gate.engine_bindings(family, self.files.__getitem__)
        for family, path, old, new in (
            ("unity", gate.WEBGL_BRIDGE, "wink_canvas_scale: function () {}", ""),
            ("unity", gate.WEBGL_BRIDGE, "wink_display_axis: function () {}", ""),
            ("unity", gate.WEBGL_BRIDGE, "wink_canvas_scale: function ()", "wink_canvas_scale: function (x)"),
            ("unity", "unity/Runtime/NativeClient.cs", "int wink_canvas_scale();", ""),
            ("unity", "unity/Runtime/NativeClient.cs", "int wink_canvas_scale()", "void wink_canvas_scale()"),
            ("unity", "unity/Runtime/NativeClient.cs", "wink_canvas_scale()", "wink_canvas_scale(int p0)"),
            ("unity", gate.WEBGL_BRIDGE, "wink_client_pair:", "wink_client_open:"),
            ("unity", gate.WEBGL_BRIDGE, "wink_client_alias: function (p0, p1, p2)", "wink_client_alias: function (p0, p1)"),
            ("unity", "unity/Runtime/NativeClient.cs", "long p1", "int p1"),
            ("unity", "unity/Runtime/NativeClient.cs", "[Out] byte[]", "byte[]"),
            ("unity", "unity/Runtime/NativeClient.cs", "wink_video_begin_with_voice", "wink_video_begin"),
            ("unity", "unity/Runtime/NativeClient.cs", "void wink_video_cancel", "int wink_video_cancel"),
            ("unity", "unity/Runtime/NativeClient.cs", "wink_client_pair", "wink_client_open"),
            ("unreal", gate.SLATE + "WinkSession.h", "wink_client_open", "wink_client_pair"),
            ("unreal", gate.SLATE + "WinkSession.h", "F1 = reinterpret_cast", "F2 = reinterpret_cast"),
            ("unreal", gate.SLATE + "WinkSession.h", "decltype(F1)", "decltype(F2)"),
            ("unreal", gate.SLATE + "WinkVoice.h", "WinkVoice.h", "stale"),
            ("unreal", "scripts/engine-client/exports.txt", "_wink_voice_begin", "_wink_voice_lab_source"),
        ):
            with self.subTest(path=path, old=old):
                modified = dict(self.files)
                modified[path] = modified[path].replace(old, new)
                with self.assertRaises(ValueError):
                    gate.engine_bindings(family, modified.__getitem__)
