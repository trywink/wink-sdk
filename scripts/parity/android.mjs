// Run from the SDK root in a disposable checkout containing android/ and the installed web workspace.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { run } from "node:test";
import { pathToFileURL } from "node:url";

const web = "web/packages/web";
const assets = "android/wink/build/generated/winkAssets/dev.trywink";
const bridge = "android/test/bridge.mjs";
const fromRoot = path => pathToFileURL(resolve(path));
assert.equal(process.argv.length, 2, "Usage: node scripts/parity/android.mjs");
const route = execFileSync("python3", ["-I", "-B", "scripts/parity/native.py", "android"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
}).trim();
if (route === "native") process.exit(0);
assert.equal(route, "legacy", "Missing adapter results");
const { compareOverlay } = await import("./browser/visual.mjs");

for (const path of ["android/bridge/build.mjs", bridge, "web/package.json", web + "/build.mjs"]) {
  assert.ok(statSync(path).isFile(), "Missing " + path);
}
const requireWeb = createRequire(fromRoot("web/package.json"));
const esbuild = requireWeb("esbuild");
const { chromium } = requireWeb("playwright");

// Compare what survived tree shaking, including future core modules. A new exception needs a parity review.
const browserOnly = [
  "main",
  "visibility",
  "area-squares",
  "find-area",
  "mark-area",
  "crop-stream",
  "page-boxes",
  "page-copy-area",
  "page-image",
  "page-files-fill",
  "page-files-mark",
  "page-files",
  "record-page",
  "record-screen",
  "page-picture",
].map(name => web + "/src/" + name + ".js");
const androidOnly = [
  ...["native", "start", "visibility", "capture", "record-screen"].map(name => "android/bridge/" + name + ".mjs"),
  ...["limits", "mp4-duration", "webm-duration", "measure"].map(name => web + "/transport/" + name + ".mjs"),
];

function modules(output) {
  return Object.keys(output.inputs).filter(path => output.inputs[path].bytesInOutput > 0);
}

function compare(actual, expected, message) {
  const missing = expected.filter(path => !actual.includes(path));
  const unexpected = actual.filter(path => !expected.includes(path));
  assert.deepEqual({ missing, unexpected }, { missing: [], unexpected: [] }, message);
}

async function reference(options) {
  const result = await esbuild.build({ ...options, bundle: true, minify: true, write: false, metafile: true });
  const outputs = Object.values(result.metafile.outputs);
  assert.equal(outputs.length, 1, "Review the shared SDK entry points");
  return modules(outputs[0]);
}

async function bundle() {
  // Observe the adapter's own builds, including its plugin. Requesting the graph does not change emitted code.
  const entry = requireWeb.cache[requireWeb.resolve("esbuild")];
  const outputs = new Map();
  entry.exports = {
    ...esbuild,
    async build(options) {
      const result = await esbuild.build({ ...options, metafile: true });
      for (const [file, output] of Object.entries(result.metafile.outputs)) {
        assert.ok(!outputs.has(file), "Duplicate Android build output " + file);
        outputs.set(file, output);
      }
      return result;
    },
  };
  try {
    await import(fromRoot("android/bridge/build.mjs"));
  } finally {
    entry.exports = esbuild;
  }
  assert.equal(outputs.size, 2, "Expected the Android overlay and transport");
  function emitted(name, entryPoint) {
    const file = assets + "/" + name;
    const output = outputs.get(file);
    assert.equal(output?.entryPoint, entryPoint, "Unexpected entry point for " + file);
    assert.equal(statSync(file).size, output.bytes, "Android bundle changed after build");
    return modules(output);
  }
  const { overlay } = await import(fromRoot(web + "/build.mjs"));
  const shared = await reference(overlay);
  for (const name of ["api", "mark", "capture", "draw", "voice", "record", "pairing", "send", "inbox", "retry", "usage", "aliases"]) {
    assert.ok(shared.includes(web + "/src/" + name + ".js"), "Missing shared feature module " + name);
  }
  for (const path of browserOnly) assert.ok(shared.includes(path), "Review obsolete browser-only exception " + path);
  const expected = shared.filter(path => !browserOnly.includes(path)).concat(androidOnly);
  const actual = emitted("android.js", "android/bridge/start.mjs");
  compare(actual, expected, "Android must use the current web modules and only the reviewed substitutions");
  const channel = web + "/transport/channel.mjs";
  const transport = await reference({ entryPoints: [channel], format: "esm", platform: "browser", define: { WINK_CLASSIC: "true" } });
  compare(emitted("wink-sealed.mjs", channel), transport, "Android must bundle the current sealed transport");
  const fonts = ["Inter-Regular", "Inter-Medium", "Inter-SemiBold", "SpaceGrotesk-Bold"].map(name => "fonts/" + name + ".woff2");
  for (const file of [...fonts, "transport/generated/pack-worker.mjs", "transport/generated/wink_transfer.wasm"]) {
    assert.ok(readFileSync(assets + "/" + file).equals(readFileSync(web + "/" + file)), "Stale Android asset " + file);
  }
  console.log("Android uses the current SDK (%d overlay inputs, %d transport inputs)", actual.length, transport.length);
}

async function launch() {
  const browser = await chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 }, serviceWorkers: "block" });
    page.setDefaultTimeout(12000);
    const origin = "https://wink.invalid";
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.routeWebSocket(/.*/, socket => socket.close());
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      return route.fulfill({ path: assets + url.pathname });
    });
    await page.addInitScript(() => {
      window.WinkAndroid = {
        starts: 0,
        postMessage(message) {
          if (message === "ready") {
            this.starts++;
            this.onmessage({ data: JSON.stringify({ app: { name: "Parity" }, metadata: {}, microphone: false }) });
          } else if (message.startsWith("{")) this.controls = JSON.parse(message);
          else throw Error("Unexpected bridge message " + message);
        },
      };
    });
    await page.goto(origin + "/index.html");
    const scripts = await page.evaluate(() => Array.from(document.scripts, tag => tag.getAttribute("src")));
    assert.deepEqual(scripts, ["android.js"], "Expected a single Android SDK script");
    assert.equal(await page.evaluate(() => window.WinkAndroid.starts), 1, "The Android bridge must start exactly once");
    await page.waitForFunction(() => window.WinkAndroid.controls?.regions.length);
    assert.equal(await page.locator("#wink-root").count(), 1, "Expected exactly one Android overlay");
    const mark = page.locator('[data-option="mark"]');
    assert.equal(await mark.count(), 1, "Expected exactly one Wink button");
    await mark.click();
    await page.waitForFunction(() => window.WinkAndroid.controls.back);
    await page.evaluate(() => window.WinkAndroid.onmessage({ data: "back" }));
    await page.waitForFunction(() => !window.WinkAndroid.controls.back);
    assert.deepEqual(errors, []);
    console.log("One Android bootstrap, one Wink button and Back returned to the host");
  } finally {
    await browser.close();
  }
}

async function bridgeTests() {
  // The separate device check opts into a dedicated emulator. This gate must always run the full simulated suite.
  delete process.env.WINK_TEST_EMULATOR;
  const required = [
    "The packaged bridge reports an Ed25519 failure without leaking browser text and starts on a capable WebView",
    "Android pairs, seals the app, language, screen and device, and opens the computer's signed reply",
    "An app with microphone access can send a voice note with a synthetic microphone",
    "A lost Android image can be retried without accepting a late success or failure",
    "A one-frame WebM with no measurable duration never becomes a sendable recording",
  ];
  const passed = [];
  const failures = [];
  let suite;
  let total;
  for await (const { type, data } of run({ files: [bridge] })) {
    if (type === "test:summary") {
      if (!data.file) total = data;
      else if (resolve(data.file) === resolve(bridge)) suite = data;
    }
    if (type === "test:fail") failures.push(data.details.error);
    if (type !== "test:pass") continue;
    if (data.skip !== undefined || data.todo !== undefined) {
      failures.push(Error("Unverified Android scenario " + data.name));
      continue;
    }
    if (data.details.type === "test") passed.push(data.name);
  }
  if (failures.length) throw new AggregateError(failures, "Android bridge tests did not all run successfully");
  const complete = result =>
    result?.success &&
    result.counts.tests >= required.length &&
    result.counts.tests === passed.length &&
    result.counts.passed === passed.length;
  assert(complete(suite) && complete(total), "Incomplete Android bridge results");
  for (const scenario of required) {
    const matches = passed.filter(name => name === scenario);
    assert.equal(matches.length, 1, "Expected exactly one Android bridge test named " + scenario);
  }
  for (const name of passed) console.log("PASS", name);
}

// Match npm run build -w @trywink/web. Vite embeds paths relative to its working directory.
execFileSync(process.execPath, ["build-worker.mjs"], { cwd: web, stdio: "inherit" });
await bundle();
execFileSync("python3", ["-I", "-B", "scripts/parity/aar.py"], { stdio: "inherit" });
await launch();
await compareOverlay("android", assets);
await bridgeTests();
