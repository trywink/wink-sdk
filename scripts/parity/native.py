"""Run native regressions on an unprivileged macOS adapter worker. This is not a runtime review."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import aar
import gate

# Do not inherit checkout credentials, user caches, proxy settings or build hooks.
# Fail closed on hosts without this sandbox. The independent verifier never runs candidate code.
PROFILE = """
(version 1)
(allow default)
(deny network*)
(deny file-read* file-write*)
(allow file-read-metadata)
(allow file-read* (literal "/") (subpath "/usr") (subpath "/bin") (subpath "/sbin") (subpath "/System")
    (subpath "/Library") (subpath "/Applications") (subpath "/dev") (subpath "/private/etc")
    (subpath "/private/var/db") (subpath "/private/var/run") (subpath "/opt/homebrew/Cellar")
    (literal "/opt/homebrew/etc/openssl@3/openssl.cnf") (subpath "/opt/homebrew/Frameworks") (subpath (param "TOOLS")) (subpath (param "ROOT")))
(deny file-read* (subpath "/Library/Keychains"))
(allow file-write* (subpath (param "ROOT")) (literal "/dev/null"))
"""
UNITY_CASES = (
    "right edge and four fifths of game height", "open on tap", "only one frame request in flight",
    "independent strokes", "a completed gesture allows capture again",
)
RULES = "Wink module rules matched the descriptor on all 150 targets (27 enabled, 123 excluded)."


def isolated(root, *args):
    gate.require(sys.platform == "darwin" and os.geteuid() != 0, "native tests require the unprivileged macOS adapter worker")
    tool = Path(args[0]).resolve(strict=True)
    tools = tool.parent if tool.name in ("dotnet", "node") else root
    if tool == Path(sys.executable).resolve():
        tools = Path(sys.base_prefix).resolve()
    gate.require(tools != Path("/"), "expected a dedicated toolchain directory")
    env = {
        "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": str(root), "TMPDIR": str(root / "tmp"),
        "ANDROID_HOME": str(root / "android-sdk"), "DOTNET_ROOT": str(tools), "DOTNET_CLI_HOME": str(root),
        "DOTNET_CLI_TELEMETRY_OPTOUT": "1", "DOTNET_GENERATE_ASPNET_CERTIFICATE": "false", "DOTNET_NOLOGO": "1",
        "DOTNET_SKIP_FIRST_TIME_EXPERIENCE": "1", "DOTNET_PROCESSOR_COUNT": "4", "DOTNET_EnableDiagnostics": "0",
        "NUGET_PACKAGES": str(root / "packages"), "LANG": "en_US.UTF-8",
    }
    command = ["/usr/bin/sandbox-exec", "-D", f"ROOT={root}", "-D", f"TOOLS={tools}", "-p", PROFILE, str(tool), *args[1:]]
    result = subprocess.run(command, env=env, cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True, timeout=180)
    if result.returncode:
        print(result.stdout[-4096:], file=sys.stderr)
        raise ValueError(f"{tool.name} failed with status {result.returncode}")
    return result.stdout.splitlines()


def dotnet(root, project):
    command = shutil.which("dotnet")
    gate.require(command, ".NET 8 required for engine tests")
    (root / "NuGet.Config").write_text("<configuration><packageSources><clear /></packageSources></configuration>")
    return isolated(root, command, "run", "--project", project, "--disable-build-servers", "-p:UseSharedCompilation=false",
                    "-p:BuildInParallel=false", "-p:NuGetAudit=false", "-p:EnableSourceLink=false",
                    "-p:EnableSourceControlManagerQueries=false")


def webgl(root):
    node = shutil.which("node")
    gate.require(node, "Node required for WebGL regressions")
    bridge = isolated(root, node, "unity/Tests~/WebGL.mjs")
    count = len(gate.ENGINE_API) + len(gate.WEBGL_ONLY_API) + len(gate.WEBGL_PLAYBACK)
    gate.require(bridge.count(f"PASS Unity WebGL bridge {count} imports") == 1, "incomplete Unity WebGL bridge")
    results = isolated(root, node, "--test", "--test-reporter=tap", "scripts/engine-client/webgl/client.test.mjs")
    passed = [line for line in results if line.startswith("# pass ")]
    gate.require(len(passed) == 1 and int(passed[0].split()[-1]) >= 10 and
                 all("# " + name + " 0" in results for name in ("fail", "skipped", "cancelled", "todo")),
                 "incomplete Unity WebGL delivery tests")


def unity(root):
    package = json.loads((root / "unity/package.json").read_bytes(), object_pairs_hook=gate.unique)
    gate.require(package["name"] == "dev.trywink.unity", "unexpected Unity package")
    webgl(root)
    output = dotnet(root, "unity/Tests~/Local.csproj")
    for case in UNITY_CASES:
        gate.require(output.count("PASS " + case) == 1, "missing or repeated Unity test: " + case)


def unreal(root):
    tests = "unreal/Tests/native.cpp"
    source = (root / tests).read_text()
    for marker in ("assert(Place.", "assert(Draft.", "assert(Remaining("):
        gate.require(marker in source and "NDEBUG" not in source, "missing Unreal assertion: " + marker)
    isolated(root, "/usr/bin/c++", "-std=c++17", "-Wall", "-Wextra", "-Werror", "-pedantic", "-UNDEBUG", tests, "-o", "native")
    isolated(root, root / "native")
    gate.require(dotnet(root, "unreal/Tests/Rules.csproj").count(RULES) == 1, "missing Unreal target rule results")


def android(root):
    aar.check_sources(root)
    lines = isolated(root, sys.executable, "-I", "-B", "android/test/test_manifest.py", "-v")
    for case in ("test_components_are_independent", "test_debug_provider", "test_release"):
        passed = [line for line in lines if line.startswith(case + " (") and line.endswith(" ... ok")]
        gate.require(len(passed) == 1, "missing or repeated Android test: " + case)
    gate.require(lines[-1:] == ["OK"], "Android manifest tests incomplete")


def run(family):
    paths, _ = gate.snapshot()
    if gate.adapter_route(family, paths, set()) == "legacy":
        return "legacy"
    gate.check_bindings(family)
    roots = (family + "/", "scripts/parity/", "ios/Sources/", "scripts/engine-client/")
    webgl_files = gate.WEBGL_MODULES if family == "unity" else set()
    gate.check_native_sources({p for p in paths if p.startswith(roots) or p in webgl_files})
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp).resolve()
        (root / "tmp").mkdir()
        for path in sorted(paths):
            include_webgl = path in webgl_files
            include_android = family == "android" and path.startswith(("ios/Sources/Wink/Fonts/", "LICENSE.md"))
            if not (path.startswith(family + "/") or include_webgl or include_android):
                continue
            target = root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(gate.git("show", ":" + path))
        {"unity": unity, "unreal": unreal, "android": android}[family](root)
    print(f"{family} native regressions passed. Runtime evidence still required.", file=sys.stderr)
    return "native"


if __name__ == "__main__":
    try:
        gate.require(len(sys.argv) == 2 and sys.argv[1] in gate.SPECIAL, "expected android, unity or unreal")
        print(run(sys.argv[1]))
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError, zipfile.BadZipFile) as error:
        sys.exit(f"Native adapter failed: {error}")
