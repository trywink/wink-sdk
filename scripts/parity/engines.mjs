// Run from the matching engine checkout after building @trywink/web and installing scripts/sealed-vectors.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { run } from "node:test";
import { pathToFileURL } from "node:url";

const engine = process.argv[2];
assert.ok(process.argv.length === 3 && ["unity", "unreal"].includes(engine), "Usage: node scripts/parity/engines.mjs unity|unreal");
const route = execFileSync("python3", ["-I", "-B", "scripts/parity/native.py", engine], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
}).trim();
if (route === "native") process.exit(0);
assert.equal(route, "legacy", "Missing adapter results");
const { compareOverlay } = await import("./browser/visual.mjs");

const unity = engine === "unity";
const suffix = unity ? "~" : "";
const tools = engine + "/Tools" + suffix;
const tests = engine + "/Tests" + suffix;
const generated = engine + "/Generated" + suffix;
const web = "web/packages/web";
const fromRoot = path => pathToFileURL(resolve(path));

const required = {
  unity: [
    "the frame decoder handles split reads and several messages in one read",
    "invalid lengths, a broken PNG signature and truncated reads are rejected",
    "a clean project needs the prepared Unity package and its web dependencies to present a first frame",
    "Unity frame, real pairing, sealed cropped PNG with ink, signed reply and silent cold start",
    "C# pipe, development and release build guards, and a presented WebGL frame at twice its CSS size",
  ],
  unreal: [
    "only desktop development games, clients and editors may load Wink",
    "C++ guards remove the entire module on excluded targets even if it is compiled directly",
    "split and coalesced Slate frames preserve RGBA, Unicode and only public labels",
    "reject incomplete, oversized, malformed and cross-project frames",
    "C++ Slate frame, real pairing, sealed PNG with ink and no text, signed reply and silent cold start",
    "a text task leaves the frame local, resumes a working reply once, and stays in this project",
    "the Node child displays the mark and the latest Slate pixels, then exits at EOF",
    "a second project's pixels never replace the first frame or receive an acknowledgement",
    "the Node child accepts consecutive frames, exits at EOF and never prints invalid frame data",
  ],
};

function stage(root) {
  const sources = unity
    ? [
        "package.json",
        "Runtime/Wink.cs",
        "Runtime/Companion.cs",
        "Runtime/TryWink.Unity.asmdef",
        "Editor/WebPlayer.cs",
        "Editor/WinkBuild.cs",
        "Editor/TryWink.Unity.Editor.asmdef",
      ]
    : [
        "Wink/Wink.uplugin",
        "Wink/Source/Wink/Wink.Build.cs",
        ...["WinkBuild.h", "WinkFrame.h", "SWinkDock.h", "WinkModule.cpp", "WinkWindow.h", "WinkWindow.cpp"].map(
          name => "Wink/Source/Wink/Private/" + name,
        ),
      ];
  for (const name of sources) {
    const file = engine + "/" + name;
    const info = lstatSync(file, { throwIfNoEntry: false });
    assert.ok(info?.isFile() && info.size > 0, "Missing plugin file " + file);
  }
  if (unity) assert.equal(JSON.parse(readFileSync("unity/package.json", "utf8")).name, "dev.trywink.unity");
  // Never reuse an earlier engine build or write into the source checkout.
  const excluded = new Set([generated, tests + "/bin", tests + "/obj", "unreal/Wink/Binaries", "unreal/Wink/Intermediate"]);
  for (const name of [engine, web, "web/package.json"]) {
    cpSync(name, join(root, name), {
      recursive: true,
      filter: path => !excluded.has(path) && basename(path) !== "node_modules" && !lstatSync(path).isSymbolicLink(),
    });
  }
  mkdirSync(join(root, "scripts"));
  for (const name of ["web/node_modules", "scripts/sealed-vectors"]) symlinkSync(resolve(name), join(root, name), "junction");
}

function modules(output) {
  return Object.keys(output.inputs).filter(name => output.inputs[name].bytesInOutput > 0);
}

async function prepare() {
  const requireWeb = createRequire(fromRoot("web/package.json"));
  const esbuild = requireWeb("esbuild");
  const { overlay } = await import(fromRoot(web + "/build.mjs"));
  const { tagFolder } = await import(fromRoot(web + "/tag-folder.mjs"));
  const reference = await esbuild.build({ ...overlay, write: false, metafile: true });
  const shared = modules(Object.values(reference.metafile.outputs)[0]);
  const replaced = [web + "/src/main.js", web + "/src/page-picture.js"];
  for (const name of replaced) assert.ok(shared.includes(name), "Review obsolete browser-only exception " + name);
  const capture = tools + "/capture.mjs";
  const entry = tools + "/entry.mjs";
  const expected = shared.filter(name => !replaced.includes(name)).concat(entry, capture);

  // Observe the actual resolver, including its importer. Merely shipping capture.mjs does not select it in the picker.
  const cache = requireWeb.cache[requireWeb.resolve("esbuild")];
  let bundle;
  cache.exports = {
    ...esbuild,
    async build(options) {
      assert.ok(!bundle, "Unexpected extra overlay build");
      const result = await esbuild.build({ ...options, metafile: true });
      const { inputs, outputs } = result.metafile;
      const picker = inputs[web + "/src/zone.js"];
      const hooks = picker?.imports.filter(item => item.original === "./capture.js").map(item => item.path);
      assert.deepEqual(hooks, [capture], "The picker did not select " + capture);
      const emitted = Object.values(outputs);
      assert.equal(emitted.length, 1, "Expected one engine overlay");
      assert.equal(emitted[0].entryPoint, entry);
      assert.deepEqual(modules(emitted[0]).sort(), expected.sort(), "Review differences from the web overlay");
      bundle = readFileSync(options.outfile);
      return result;
    },
  };
  try {
    await import(fromRoot(tools + "/prepare.mjs"));
  } finally {
    cache.exports = esbuild;
  }
  assert.ok(bundle, "The adapter did not build an overlay");
  // Apply the SDK's own tag transformation to the observed build, independently of what the preparer chose to ship.
  cpSync(web, "payload", { recursive: true });
  writeFileSync("payload/wink.js", bundle);
  await tagFolder("payload", "expected");
  cpSync(web + "/THIRD-PARTY-NOTICES.md", "expected/THIRD-PARTY-NOTICES.md");
  const assets = readdirSync("expected", { recursive: true }).sort();
  assert.deepEqual(readdirSync(generated + "/wink", { recursive: true }).sort(), assets, "Unexpected engine assets");
  for (const name of assets) {
    const file = join("expected", name);
    if (!lstatSync(file).isFile()) continue;
    assert.ok(readFileSync(file).equals(readFileSync(join(generated, "wink", name))), "Stale engine asset " + name);
  }
  assert.equal(readFileSync(generated + "/node", "utf8"), process.execPath);
  const marks = ["l", "r"].map(side => readFileSync(generated + "/mark-" + side + (unity ? ".png" : ".bgra")));
  for (const mark of marks) {
    if (unity) {
      assert.equal(mark.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(mark.readUInt32BE(16), 128);
      assert.equal(mark.readUInt32BE(20), 128);
    } else assert.equal(mark.length, 128 * 128 * 4);
  }
  assert.ok(!marks[0].equals(marks[1]), "Expected two different marks");
  console.log("PASS", engine, "capture selected and packaged with", expected.length, "overlay inputs");
}

function checkRules() {
  const args = ["run", "--project", tests + "/Rules.csproj", "--disable-build-servers", "-p:NuGetAudit=false"];
  const output = execFileSync("dotnet", args, { encoding: "utf8", timeout: 120000 });
  const result = "Wink module rules matched the descriptor on all 150 targets (27 enabled, 123 excluded).";
  assert.ok(output.split(/\r?\n/).includes(result), "Missing Unreal module rules result");
  console.log("PASS", result);
}

async function checkTests() {
  const files = readdirSync(tests, { recursive: true })
    .filter(name => name.endsWith(".test.mjs") || name === "integration.mjs")
    .map(name => resolve(tests, name));
  assert.ok(files.includes(resolve(tests, "integration.mjs")), "Missing " + engine + " integration suite");
  const pending = new Set(required[engine]);
  let summary;
  for await (const { type, data } of run({ files, concurrency: 1, timeout: 150000 })) {
    if (type === "test:summary" && !data.file) summary = data;
    if (type === "test:fail") console.error(data.name, data.details.error);
    if (type !== "test:pass" || data.details.type !== "test") continue;
    if (data.skip !== undefined || data.todo !== undefined) console.error("Unverified scenario", data.name);
    else {
      console.log("PASS", data.name);
      if (required[engine].includes(data.name)) assert.ok(pending.delete(data.name), "Duplicate scenario: " + data.name);
    }
  }
  const counts = summary?.counts;
  const clean = ["skipped", "todo", "cancelled", "failed"].every(name => counts?.[name] === 0);
  assert.ok(summary?.success && clean && counts.tests === counts.passed, "Failed, skipped or incomplete " + engine + " tests");
  assert.deepEqual([...pending], [], "Missing required " + engine + " scenarios");
  assert.ok(counts.tests >= required[engine].length, "Too few executed " + engine + " tests");
  console.log("PASS", engine, counts.passed, "synthetic adapter tests. No editor or player was launched.");
}

const checkout = process.cwd();
const root = mkdtempSync(join(tmpdir(), "wink-engine-"));
try {
  stage(root);
  process.chdir(root);
  const home = resolve("home");
  mkdirSync(home);
  const temp = resolve("temp");
  mkdirSync(temp);
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    DOTNET_CLI_HOME: home,
    DOTNET_CLI_TELEMETRY_OPTOUT: "1",
    NUGET_PACKAGES: join(home, "nuget"),
    NuGetAudit: "false",
    UseSharedCompilation: "false",
    MSBUILDDISABLENODEREUSE: "1",
  });
  await prepare();
  await compareOverlay(engine);
  if (!unity) checkRules();
  await checkTests();
} finally {
  process.chdir(checkout);
  rmSync(root, { force: true, recursive: true });
}
