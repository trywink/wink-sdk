"""Plan the full SDK test matrix and check its runtime evidence. Run at repository root."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys


# Load only the copy beside this verifier. Never resolve a candidate module via the working directory.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import proof
import contribute

REGISTRY = "ui/parity/targets.json"
OPTIONS = "ui/options.json"
CONTROLS = "ui/parity/controls.json"
FLOWS = "ui/parity/flows.json"
EVIDENCE = "ui/parity/evidence/"
KEYS = (REGISTRY, OPTIONS, CONTROLS, FLOWS)
ID = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*")
HOSTS = {"apple", "web"}
ANDROID = "android/wink/src/main/java/dev/trywink/"
SLATE = "unreal/Wink/Source/Wink/Private/"
# Keep the old browser regressions for checkouts that actually have the companion.
# Test files can remain as history on a native branch. Only SDK source selects a route.
SPECIAL = {
    "android": (ANDROID + "Wink.kt", ANDROID + "AppPage.kt", "android/test/bridge.mjs"),
    "unity": ("unity/Runtime/Wink.cs", "unity/Runtime/Companion.cs", "unity/Tests~/integration.mjs"),
    "unreal": ("unreal/Wink/Wink.uplugin", SLATE + "WinkWindow.cpp", "unreal/Tests/integration.mjs"),
}
NATIVE_MARKERS = {
    "android": {ANDROID + "NativeStyle.kt", ANDROID + "DraftCounter.kt"},
    "unity": {"unity/Runtime/Bar.cs", "unity/Runtime/Draft.cs", "unity/Runtime/PointerShield.cs"},
    "unreal": {SLATE + file for file in ("SWinkDock.cpp", "WinkDraft.h", "WinkPlacement.h")},
}
ENGINE_BRIDGE = {
    "ios/Sources/Wink/Engine/EngineClient.swift", "ios/Sources/Wink/Engine/WinkVideo.swift",
    "ios/Sources/Wink/Engine/WinkVoice.swift", "ios/Sources/Wink/Engine/EngineViewer.swift",
    *("scripts/engine-client/" + name for name in (
        "build.sh", "check-abi.sh", "glyph-test.c", "Package.template", "WinkClient.h", "WinkVideo.h", "WinkVoice.h", "Loopback.swift.inc", "exports.txt",
    )),
}
# C# imports provided by the browser alone. Keep the shared native ABI unchanged.
WEBGL_ONLY_API = {"canvas_scale": "", "sync_drawings": "", "display_axis": ""}
WEBGL_PLAYBACK = {"preview_status": 4, "preview_control": 2, "preview_frame": 3}
WEBGL_BRIDGE = "unity/Plugins/WebGL/WinkUnityBridge.jslib"
WEBGL_MODULES = {"scripts/engine-client/webgl/" + name + ".mjs" for name in (
    "build", "package", "entry", "client", "events", "preview", "media", "client.test", "test",
)} | {
    "web/packages/web/transport/mp4-duration.mjs",
    "web/packages/web/transport/limits.mjs",
}
NATIVE_FILES = {
    "android": {
        *(ANDROID + name + ".kt" for name in ("Overlay", "WinkInitProvider", "AppCapture", "WinkStartup")),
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
        "android/example/build.gradle.kts", "android/settings.gradle.kts", "android/gradle.properties",
        "android/wink/src/test/java/dev/trywink/WinkStartupTest.kt",
        "android/example/src/androidTest/java/dev/trywink/example/OverlayTest.kt",
        "android/test/test_manifest.py", "android/test/verify-apks.py", "scripts/parity/aar.py", "scripts/parity/test_aar.py",
    },
    "unity": {
        "unity/Runtime/AttachmentViewer.cs", *ENGINE_BRIDGE, WEBGL_BRIDGE, *WEBGL_MODULES, "unity/Runtime/WinkWebAssets.cs",
        "scripts/engine-client/webgl/WinkUnityClient.jspre.meta", "unity/Tests~/WebGL.mjs",
        "unity/Runtime/NativeClient.cs", "unity/Runtime/Connections.cs",
        "unity/package.json", "unity/Runtime/TryWink.Unity.asmdef", "unity/Runtime/Art.cs", "unity/Runtime/TextBalance.cs",
        "unity/Tests~/Local.csproj", "unity/Tests~/Local.cs", "unity/Tests~/InputCases.cs", "unity/Tests~/Underlay.cs",
    },
    "unreal": {
        *ENGINE_BRIDGE, SLATE + "WinkClient.h",
        "unreal/Wink/Source/Wink/Wink.Build.cs", SLATE + "WinkModule.cpp", SLATE + "SWinkDock.h",
        "unreal/Tests/Rules.csproj", "unreal/Tests/Rules.cs", "unreal/Tests/native.cpp",
    },
}
NATIVE_TESTS = {
    "android": (
        "android/test/", "android/development/src/test/", "android/wink/src/test/", "android/wink/src/androidTest/",
        "android/example/src/androidTest/", "android/example/src/labTest/",
    ),
    "unity": ("unity/Tests~/",),
    "unreal": ("unreal/Tests/",),
}
# Only these support directories do not define integrations. New top-level or nested packages must register.
SUPPORT = {".github", "brand", "docs", "scripts", "ui"}
PARENTS = {"ios/Sources", "web/packages", "web/examples"}
ROOT_FILES = {".gitignore", ".swift-format", "Package.swift"}
TOOL_PACKAGES = {"scripts/parity/browser/package.json", "scripts/sealed-vectors/package.json"}
MANIFESTS = {
    "package.json", "pubspec.yaml", "package.swift", "go.mod", "cargo.toml", "pyproject.toml", "setup.py", "cmakelists.txt",
    "androidmanifest.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "pom.xml", "project.godot",
}
MANIFEST_SUFFIXES = (".csproj", ".podspec", ".xcodeproj", ".uplugin", ".uproject", ".asmdef")



def require(ok, message):
    if not ok:
        raise ValueError(message)


def git(*args):
    return subprocess.check_output(["git", *args])


def check_index_files(paths, check):
    """Read each staged blob once through a single Git process, never the worktree."""
    if not paths:
        return
    with subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        try:
            for path in sorted(paths):
                require(not any(c in path for c in "\r\n\0"), "unsupported index path")
                proc.stdin.write(b":" + path.encode("utf-8") + b"\n")
                proc.stdin.flush()
                header = proc.stdout.readline().split()
                require(len(header) == 3 and header[1] == b"blob" and header[2].isdigit(),
                        "missing or invalid staged file " + path)
                length = int(header[2])
                data = proc.stdout.read(length)
                require(len(data) == length and proc.stdout.read(1) == b"\n", "truncated staged file " + path)
                check(path, data)
            proc.stdin.close()
            require(proc.stdout.read(1) == b"" and proc.wait() == 0, "unexpected Git batch output")
        finally:
            if proc.poll() is None:
                proc.kill()


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key " + key)
        result[key] = value
    return result


def invalid_constant(number):
    raise ValueError("invalid number " + number)


def read(view, path):
    return json.loads(git("show", view + ":" + path), object_pairs_hook=unique, parse_constant=invalid_constant)


def readable(value):
    return type(value) is str and value.isprintable() and value.strip()


def rows(view, path, prefix=""):
    data = read(view, path)
    if path == OPTIONS:
        data = data["options"]
    require(type(data) is list and data, "expected a nonempty array in " + path)
    result = {}
    for row in data:
        name = row["id"]
        require(name.startswith(prefix) and ID.fullmatch(name[len(prefix):]), "bad id in " + path)
        require(name not in result, "duplicate id " + name)
        if path in (CONTROLS, FLOWS):
            require(set(row) == {"id", "action", "expect"}, "unexpected scenario fields in " + name)
            for field in ("action", "expect"):
                require(readable(row[field]), "missing " + field + " in " + name)
        if path == OPTIONS:
            require(readable(row["what"]), "missing description in " + name)
        result[name] = row
    return result


def registry(view):
    families = rows(view, REGISTRY)
    # Compare a pre-move base with the same Apple modules under ios/. Never rewrite candidate paths.
    if view and "apple" in families:
        roots = families["apple"]["roots"]
        if isinstance(roots, list):
            families["apple"]["roots"] = ["ios/" + r if isinstance(r, str) and r.startswith("Sources/") else r for r in roots]
    for name in sorted(HOSTS | SPECIAL.keys()):
        require(name in families, "missing family " + name)
    roots, targets = set(), set()
    for name, row in families.items():
        require(name not in {"adapters", "browser", "engines", "web-suite"}, "reserved runner: " + name)
        require(set(row) == {"id", "roots", "targets", "required"}, "bad registry fields for " + name)
        require(type(row["required"]) is bool and (name in SPECIAL or row["required"]), "bad requirement for " + name)
        for key, seen in (("roots", roots), ("targets", targets)):
            items = row[key]
            require(type(items) is list and items, "empty " + key + " in " + name)
            for item in items:
                require(type(item) is str and item.casefold() not in seen, "duplicate " + key)
                if key == "roots":
                    parent, _, child = item.rpartition("/")
                    require(parent in PARENTS or (not parent and name == item), "unsupported integration root " + item)
                    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", child), "bad integration root")
                else:
                    require(ID.fullmatch(item), "bad target id")
                seen.add(item.casefold())
    require("ios-phone" in families["apple"]["targets"], "Apple must own the ios-phone reference")
    for name in SPECIAL:
        require(families[name]["roots"] == [name], "bad reserved root for " + name)
    return families


def roots_in(paths):
    roots = set()
    for path in paths:
        first, sep, _ = path.partition("/")
        if not sep:
            require(path in ROOT_FILES or path.endswith(".md"), "register sources in a dedicated directory: " + path)
            continue
        if first in SUPPORT or path.startswith("ios/Tests/"):
            leaf = path.rsplit("/", 1)[-1].casefold()
            manifest = leaf in MANIFESTS or leaf.endswith(MANIFEST_SUFFIXES) or ".xcodeproj/" in path.casefold()
            require(not manifest or path in TOOL_PACKAGES, "unregistered package in support files: " + path)
            continue
        if first in ("web", "ios"):
            if path in ("web/README.md", "web/package.json", "web/package-lock.json", "web/biome.jsonc"):
                continue
            parent = "/".join(path.split("/")[:2])
            require(parent in PARENTS, "unregistered source path " + path)
            child, slash, _ = path[len(parent) + 1:].partition("/")
            require(slash, "unregistered source path " + path)
            roots.add(parent + "/" + child)
        else:
            roots.add(first)
    return roots


def adapter_route(name, paths, base_paths):
    entry, companion, suite = SPECIAL[name]
    markers = NATIVE_MARKERS[name]
    runner = "android" if name == "android" else "engines"
    required = {entry, "scripts/parity/native.py", "scripts/parity/adapters.mjs", "scripts/parity/" + runner + ".mjs"}
    native = bool(markers & (paths | base_paths))
    if native:
        require(companion not in paths, "mixed native and companion SDK in " + name)
        required |= markers | NATIVE_FILES[name] | {"scripts/parity/test_native.py"}
        if markers & base_paths:
            extensions = (".cs", ".csproj", ".kt", ".py", ".cpp", ".h")
            required.update(p for p in base_paths if p.startswith(NATIVE_TESTS[name]) and p.endswith(extensions))
    else:
        required |= {companion, suite}
    if native and name == "android":
        example = "android/example/build.gradle.kts"
        require(example in paths, "missing " + example)
        versions = re.findall(rb'debugImplementation\("dev\.trywink:wink:(\d+\.\d+\.\d+)"\)', git("show", ":" + example))
        require(len(versions) == 1, "expected one native Android Maven dependency")
        required.add("android/package-maven.py")
        require(not any(p.startswith("android/maven/") for p in paths), "generated Maven packages must stay out of Git")
    for path in sorted(required):
        require(path in paths, "missing or empty " + path)
    check_index_files(required, lambda path, data: require(data.strip(), "missing or empty " + path))
    return "native" if native else "legacy"


def check_registry(families, paths, previous, base_paths, full):
    roots = roots_in(paths)
    before = roots_in("ios/" + p if p.startswith(("Sources/", "Tests/")) else p for p in base_paths)
    require(before <= roots, "integration removed: " + ", ".join(sorted(before - roots)))
    if not previous:
        # Before the first registry, only the host packages already in the trusted tree
        # can use the built-in runners. A new consumer needs its own suite.
        for name, prefix in (("apple", "ios/Sources/"), ("web", "web/")):
            for root in families[name]["roots"]:
                require(root in before and root.startswith(prefix), "unexpected bootstrap root for " + name + ": " + root)
    active, absent = [], []
    for name, old in previous.items():
        require(name in families, "missing family " + name)
        new = families[name]
        require(not old["required"] or new["required"], "requirement removed for " + name)
        require(set(old["roots"]) == set(new["roots"]), "register a separate suite for new roots in " + name)
        require(set(old["targets"]) <= set(new["targets"]), "lost targets in " + name)
    for name, row in families.items():
        expected = set(row["roots"])
        present = expected & roots
        if not present:
            require(not (row["required"] or full), "missing integration " + name)
            absent.append(name)
        else:
            require(present == expected, "incomplete integration " + name)
            active.extend(row["targets"])
            roots -= present
            if name in SPECIAL:
                adapter_route(name, paths, base_paths)
        if name not in HOSTS:
            runner = "engines" if name in ("unity", "unreal") else name
            require("scripts/parity/" + runner + ".mjs" in paths, "missing suite for " + name)
    require(not roots, "unregistered integration: " + ", ".join(sorted(roots)))
    for runner in ("adapters", "browser", "browser/visual", "web-suite"):
        require("scripts/parity/" + runner + ".mjs" in paths, "missing suite " + runner)
    return active, absent


# Allow only the approved one-way migration. All other published rows remain immutable.
def published_case_matches(path, previous, current):
    if current == previous:
        return True
    return (path == FLOWS and previous == {
        "id": "flow.viewport-change",
        "action": "Draw on a target. Resize or rotate the view, change scale, crop the target and send the capture to the test host.",
        "expect": "The stroke stays on the target both on screen and in the received pixels. The mark and tools are absent from the capture."
    } and current == {
        "id": "flow.viewport-change",
        "action": "Draw on a target. Resize without rotating, change scale, crop and send. On devices that rotate, draw again and turn between portrait and landscape. Compare with Erase, then draw again.",
        "expect": "Resizing and scale changes preserve the stroke on screen and in the received crop. A quarter turn clears active ink like Erase on screen and in a new capture. Saved drawings survive and drawing still works. Captures exclude the mark and tools."
    })


def cases(base, base_paths):
    tables = []
    for path, prefix in ((OPTIONS, ""), (CONTROLS, "control."), (FLOWS, "flow.")):
        candidate = rows("", path, prefix)
        if path in base_paths:
            for name, old in rows(base, path, prefix).items():
                require(published_case_matches(path, old, candidate.get(name)), "removed or changed published case " + name)
        tables.append(candidate)
    options, controls, flows = tables
    require(list(controls) == ["control." + name for name in options], "controls must follow ui/options.json exactly")
    # The trusted verifier also defines the mandatory gesture scenarios.
    require(proof.MEASUREMENTS.keys() <= flows.keys(), "missing measured gesture scenario")
    require(proof.COUNTER in controls, "missing measured composer counter")
    return [*controls, *flows]


def snapshot():
    require(not git("rev-parse", "--show-prefix").strip(), "run from the repository root")
    require(not git("diff", "--no-ext-diff", "--name-only", "-z"), "stage candidate changes before planning")
    require(not git("ls-files", "-o", "--exclude-standard", "-z"), "untracked files in candidate")
    digest = hashlib.sha256()
    paths = set()
    for record in git("ls-files", "-s", "-z").split(b"\0")[:-1]:
        info, raw = record.split(b"\t", 1)
        mode, _, stage = info.split()
        require(mode in (b"100644", b"100755") and stage == b"0", "unsupported entry or unmerged index")
        name = raw.decode("utf-8")
        paths.add(name)
        require(not name.startswith(EVIDENCE), "keep runtime evidence outside the checkout")
        digest.update(record + b"\0")
    return paths, digest.hexdigest()


def plan(revision, full):
    base = git("rev-parse", "--verify", "--end-of-options", revision + "^{commit}").decode().strip()
    base_paths = set(git("ls-tree", "-r", "--name-only", "-z", base).decode().split("\0")[:-1])
    paths, source = snapshot()
    require(set(KEYS) <= paths, "missing SDK contract")
    previous = registry(base) if REGISTRY in base_paths else {}
    families = registry("")
    targets, absent = check_registry(families, paths, previous, base_paths, full)
    if absent:
        print("Absent from this tree, no result: " + ", ".join(absent), file=sys.stderr)
    # Only the registered web consumers may present Wink as a web overlay.
    # A new non-web family needs an in-process UI even on its first submission.
    surfaces = {"apple": "apple-native", "android": "android-native", "unity": "unity-engine", "unreal": "unreal-slate"}
    native = {
        target: surfaces.get(family, "host-native")
        for family, spec in families.items() if family != "web" and family not in absent
        for target in spec["targets"]
    }
    return {"version": 8, "source": source, "cases": cases(base, base_paths), "targets": targets, "native": native}


# Early rejection of known web adapters. Passing this scan alone proves neither native
# presentation nor the contents of a compiled package. The runtime review is required.
NATIVE_ROOTS = {
    "android": ("android/wink/src/", "android/wink/build.gradle.kts",
                "android/development/src/", "android/development/build.gradle.kts"),
    "unity": ("unity/Runtime/", "unity/Editor/", "unity/Plugins/", "unity/package.json"),
    "unreal": ("unreal/Wink/",),
}
ENGINE_FONTS = {"unity": "unity/Fonts", "unreal": "unreal/Wink/Resources/Fonts"}
TYPEFACES = ("Inter-Regular.ttf", "Inter-Medium.ttf", "Inter-SemiBold.ttf", "SpaceGrotesk-Bold.ttf")
WEB_RUNTIME = re.compile(
    rb"android(x)?\.webkit|\b(?:WebView|WKWebView|WebViewFeature|SWebBrowser|WebBrowserWidget)\b|\bimport\s+WebKit\b"
    rb"|\bProcessStartInfo\b|\bProcess\s*\.\s*Start\b|\bCreateProc\b|window\.mjs|Generated~/node",
    re.IGNORECASE,
)


# ABI checks complement the in-engine exercises. Read only indexed files.
UNREAL_ONLY_API = {"client_drafts_read": "oi", "client_drafts_write": "bi"}
ENGINE_API = {
    "client_preview": "sbii", "client_preview_close": "", "client_image": "oi", "client_glyph": "sioi",
    "client_open": "ss", "client_pair": "ss", "client_confirm": "si", "client_alias": "sl",
    "client_send": "sbi", "client_action": "ssssi", "client_media": "sbii", "client_reply_media": "sssbii",
    "client_close": "", "client_poll": "oi", "client_refresh": "", "client_echo": "",
    "client_thumbnail": "si", "client_thumbnail_read": "oi",
    "client_screen": "ss", "client_active": "i", "client_capture_voice": "sbiibi", "client_reply_capture_voice": "sssbiibi",
    "video_available": "", "video_begin": "iii", "video_begin_with_voice": "iii", "video_frame": "bii", "video_finish": "i", "video_poll": "oi",
    "video_cancel": "", "voice_available": "", "voice_begin": "", "voice_level": "", "voice_next_level": "", "voice_finish": "",
    "voice_poll": "oi", "voice_cancel": "",
}
VOID_API = {"client_close", "video_cancel", "voice_cancel"}


def engine_bindings(family, read):
    if family not in ("unity", "unreal"):
        return
    names = {"wink_" + key for key in ENGINE_API | UNREAL_ONLY_API}
    exports = read("scripts/engine-client/exports.txt").splitlines()
    require(exports == sorted("_" + name for name in names), "unexpected engine export inventory")
    if family == "unreal":
        for name in ("WinkClient.h", "WinkVideo.h", "WinkVoice.h"):
            require(read(SLATE + name) == read("scripts/engine-client/" + name), "outdated Unreal header " + name)
        session = read(SLATE + "WinkSession.h")
        imports = re.findall(r'dlsym\(\s*Library,\s*"(wink_[a-z_]+)"\s*\)', session)
        require(sorted(imports) == sorted(names), "missing or repeated Unreal binding")
        members = re.findall(r'decltype\(&(?P<api>wink_[a-z_]+)\)\s+(\w+)\s*=\s*nullptr;', session)
        assignments = re.findall(
            r'(\w+)\s*=\s*reinterpret_cast<decltype\((\w+)\)>\(dlsym\(Library, "(wink_[a-z_]+)"\)\);', session)
        require(sorted(api for api, _ in members) == sorted(names) and len({field for _, field in members}) == len(names)
                and sorted(assignments) == sorted((field, field, api) for api, field in members),
                "Unreal binding field, signature or assignment mismatch")
        return
    source = "\n".join(read("unity/Runtime/" + name + ".cs") for name in ("GameRecording", "VoiceRecording", "NativeClient"))
    bridge = read(WEBGL_BRIDGE)
    exports = re.findall(r"^\s*wink_([a-z_]+):\s*function\s*\(([^()]*)\)", bridge, re.MULTILINE)
    unity_api = ENGINE_API | WEBGL_ONLY_API
    arities = {name: len(sig) + sig.count("l") for name, sig in unity_api.items()}
    arities.update(WEBGL_PLAYBACK)
    require(sorted(name for name, _ in exports) == sorted(arities), "missing or repeated Unity WebGL binding")
    for name, args in exports:
        # Emscripten can split a 64-bit revision into low and high words.
        arity = len(args.split(",")) if args.strip() else 0
        require(arity == arities[name], "unexpected WebGL signature wink_" + name)
    types = {"s": "string", "i": "int", "l": "long", "b": "byte[]", "o": "[Out] byte[]"}
    declarations = re.findall(r'\[DllImport\(Library\)\]\s+private static extern (int|void) wink_([a-z_]+)\(([^()]*)\);', source)
    require(sorted(name for _, name, _ in declarations) == sorted(unity_api), "missing or repeated Unity binding")
    for result, name, args in declarations:
        actual = [arg.strip().rsplit(" ", 1)[0] for arg in args.split(",")] if args.strip() else []
        require(actual == [types[t] for t in unity_api[name]] and result == ("void" if name in VOID_API else "int"),
                "unexpected Unity signature wink_" + name)


def check_bindings(family):
    engine_bindings(family, lambda path: git("show", ":" + path).decode("utf-8"))


def check_engine_fonts(family, paths):
    assets = {}
    for folder in ("ios/Sources/Wink/Fonts", ENGINE_FONTS[family]):
        names = {folder + "/" + face for face in TYPEFACES}
        require(names <= paths, "missing typefaces: " + ", ".join(sorted(names - paths)))
        check_index_files(names, assets.__setitem__)
    for face in TYPEFACES:
        expected = assets["ios/Sources/Wink/Fonts/" + face]
        require(expected and assets[ENGINE_FONTS[family] + "/" + face] == expected, f"wrong {family} typeface: {face}")


def scan_runtime(paths, roots):
    runtime = []
    for path in sorted(paths):
        if not path.startswith(roots):
            continue
        suffix = Path(path).suffix.lower()
        # Only Unity's development WebGL bridge runs JavaScript in the host browser.
        if path in WEBGL_MODULES or path == WEBGL_BRIDGE:
            runtime.append(path)
            continue
        require(suffix not in (".jspre", ".jslib", ".mjs", ".js", ".cjs", ".html", ".htm"), "web asset in SDK runtime: " + path)
        if suffix in (".kt", ".kts", ".java", ".cs", ".cpp", ".mm", ".h", ".hpp", ".uplugin", ".json",
                      ".swift", ".m", ".c", ".cc", ".inc", ".rs", ".dart", ".objc", ".xml", ".gradle", ".gd"):
            runtime.append(path)
    check_index_files(runtime, lambda path, data: require(
        not WEB_RUNTIME.search(data), "review web or companion dependency in " + path))


def check_native_sources(paths, full=False):
    found = []
    for family, roots in NATIVE_ROOTS.items():
        if not any(path.startswith(family + "/") for path in paths):
            require(not full, "missing native review for " + family)
            continue
        require(adapter_route(family, paths, set()) == "native", "companion cannot qualify as native: " + family)
        found.append(family)
        scan_runtime(paths, roots)
        if family == "unity":
            scan_runtime(WEBGL_MODULES, ("web/",))
        if family in ENGINE_FONTS:
            check_engine_fonts(family, paths)
    # Include the in-process Swift bridge and every newly registered native consumer.
    scan_runtime(paths, ("ios/Sources/", "scripts/engine-client/"))
    for name, row in registry("").items():
        if name in HOSTS or name in SPECIAL:
            continue
        roots = tuple(root + "/" for root in row["roots"])
        if any(path.startswith(roots) for path in paths):
            scan_runtime(paths, roots)
            found.append(name)
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["plan", "verify", "runners", "native"])
    parser.add_argument("--base", required=True, help="trusted base ref or commit")
    parser.add_argument("--all", action="store_true", help="require every reserved integration to be present")
    parser.add_argument("--plan", type=Path, help="external full plan beside this run's runtime evidence")
    args = parser.parse_args()
    require(args.command == "verify" or args.plan is None, "--plan applies only to verify")
    if args.command == "native":
        git("rev-parse", "--verify", "--end-of-options", args.base + "^{commit}")
        found = check_native_sources(snapshot()[0], args.all)
        require(found, "no Android, Unity or Unreal source in this checkout")
        for family in found:
            check_bindings(family)
        print("Source scan only, runtime review still required: " + ", ".join(found))
        return
    candidate = plan(args.base, args.all or args.command == "verify")
    if args.command == "plan":
        print(json.dumps(candidate, indent=2))
    elif args.command == "runners":
        for name, row in registry("").items():
            if name not in HOSTS and row["targets"][0] in candidate["targets"]:
                print(name)
    else:
        require(args.plan is not None, "missing external runtime evidence plan (--plan)")
        contribute.check(args.plan, candidate)
        paths, source = snapshot()
        require(source == candidate["source"], "candidate changed while checking runtime evidence")
        for family in check_native_sources(paths, full=True):
            check_bindings(family)
        print(f"Verified the runtime review for {len(candidate['targets'])} targets and {len(candidate['cases'])} cases.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RecursionError, KeyError, TypeError, AttributeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"SDK parity failed: {error}")
