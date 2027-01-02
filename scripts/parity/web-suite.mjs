// Run from the repository root with Node 24.7+, Python 3 and Google Chrome.
//   npm ci --prefix web && npm ci --prefix scripts/sealed-vectors
//   (cd web && npx --no-install playwright install firefox webkit)
//   node scripts/parity/web-suite.mjs
// To include the examples, install scripts/parity/browser with npm ci first and pass --with-browser.
// For separate CI workspaces, require both --overlay (web/ and Chrome only) and --hosts
// (all prerequisites above, including the examples). Each workspace builds once.
// The ordinary development command still permits missing Firefox and WebKit.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { accessSync, constants, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const browsers = ["chrome", "firefox", "webkit"];
const acrossBrowsers = ["strict-page", "one-tag", "page-focus"];
const chromeTests = [
  "dev-server",
  "origin",
  "voice-note",
  "keyboard",
  "two-tabs",
  "viewer",
  "direction",
  "local-page",
  "conversation-room",
  "markdown",
];
const nodeFiles = [
  "next/test/adapter.mjs",
  "vite/test/plugin.mjs",
  ...["transport-unit", ...acrossBrowsers, ...chromeTests].map(name => `web/test/${name}.mjs`),
];
const pages = [
  "transport.js",
  "nowhere.js",
  "cloud.js",
  "status.js",
  "recording.js-screen",
  "recording.js-page",
  "queue-media.js",
  "region.js",
  "page-region.js",
  "tab-region.js",
  "tab-whole.js",
  "voice.js",
  "bar-size.js",
  "letters.js",
  "measure.js",
  ...[
    "rename",
    "twoTabs",
    "launchFails",
    "revoked",
    "otherDevice",
    "newPairing",
    "pastReset",
    "anotherDay",
    "inbox",
    "storageFull",
    "damaged",
  ].map(name => `panel.js-${name}`),
  ...["found", "again", "refused"].map(name => `window-region.js-${name}`),
];

// A separate, fresh directory per npm command. No parsing of npm banners, ANSI text or terminal summaries.
const evidence = process.env.WINK_WEB_EVIDENCE;
const fileName = file => relative(process.env.WINK_WEB_PACKAGES, file);
function save(kind, data) {
  writeFileSync(join(evidence, `${kind}-${process.pid}.json`), JSON.stringify(data), { flag: "wx" });
}

// A second node:test reporter, alongside the normal spec reporter. Empty entry points can pass as files
// in the aggregate summary. Only a file's own summary and its individual passing cases count.
export default async function* reporter(source) {
  const cases = [],
    summaries = [];
  for await (const { type, data } of source) {
    if (type === "test:pass" && data.file && data.skip === undefined && data.todo === undefined && data.details.type === "test")
      cases.push({ file: fileName(data.file), name: data.name });
    if (type === "test:summary") summaries.push({ file: data.file && fileName(data.file), ...data.counts, success: data.success });
  }
  save("node", { cases, summaries });
  for (const summary of summaries) {
    if (summary.file) yield `Web suite observed ${summary.passed} passed tests in ${summary.file}.\n`;
  }
}

// Observe process launches and structured log arguments in the existing runners without replacing any browser or test.
function observe(file) {
  if (builds.includes(file)) {
    assert(!process.env.WINK_WEB_PREBUILT, "Unexpected rebuild in a consumer: " + file);
    process.once("exit", status => save("build", { file, status }));
  }
  if (!file.startsWith("web/test/")) return;
  const launches = [],
    logs = [];
  channel("child_process").subscribe(({ process: child }) => {
    child.once("spawn", () => {
      const args = child.spawnargs;
      if (args.includes("--remote-debugging-pipe")) launches.push("chrome");
      if (args.includes("--remote-debugging-port=0")) launches.push("direct");
      if (args.includes("-juggler-pipe") && child.spawnfile === process.env.WINK_WEB_FIREFOX) launches.push("firefox");
      if (args.includes("--inspector-pipe") && child.spawnfile === process.env.WINK_WEB_WEBKIT) launches.push("webkit");
    });
  });
  // Node can prepend inspection options to this array after notifying subscribers.
  if (["web/test/run.mjs", "web/test/run-sealed.mjs", "web/test/resume.mjs"].includes(file))
    channel("console.log").subscribe(args => logs.push([...args]));
  process.once("exit", status => save("runner", { file, launches, logs, status }));
}

function single(items, description) {
  assert.equal(items.length, 1, `Expected one ${description}, found ${items.length}`);
  return items[0];
}

function runner(records, name) {
  const file = `web/test/${name}.mjs`;
  const result = single(
    records.filter(record => record.file === file),
    file,
  );
  assert.equal(result.status, 0, `${file} failed`);
  return result;
}

// These are the exact labels emitted by the existing tests. Keep additions open-ended, but
// require each reviewed scenario in its own page or engine even if every summary is green.
const queueCases = {
  "lost-post-before-edit": "a lost POST replays A before the file edit sends B, even with identical file metadata",
  "flow.retry-with-files": "one retry preserves the channel, thread, first option, text and media",
  "retry-replacement": "the replacement appears once without a duplicate failed bubble or stale retry button",
  "conversation-order": "once it can go, the conversation goes in order",
};
const recoveryCases = {
  "flow.hidden-reply-deadline": "a retry deadline cannot wake a hidden page",
  "stale-connection": "a resting page cannot drain replies using the previous connection",
  "fresh-host": "reaching the relay still waits for the computer to confirm it is back",
  "send-interval": "the queue respects the relay send interval",
  "retry-deadline": "only the refused reply retries, after the deadline",
  "ordered-replies": "reconnecting sends each reply once, in order, including both answers",
};
const engineCases = {
  "one-tag": [
    "the tag is enough on localhost, wherever and however it is written",
    "a project and a server of one's own",
    "it starts nowhere else unless the tag names the address",
    "a page that changes without being loaded keeps one overlay",
    "one overlay when the tag is written twice or an adapter is in the page too",
    "with a file missing it says so",
    "a policy that stops its files is told apart from a file that is missing",
    "with a hash, and with the integrity of every file",
  ],
  "strict-page": [
    "a nonce, strict-dynamic and Trusted Types",
    "a nonce alone",
    "its own files alone",
    "what the page stops is said once, with what to add",
  ],
};

// A checkout before the recovery change has no such sequence. Once published, removal
// from the candidate must not remove the requirement. Never execute code from either tree.
const queueSource = "web/packages/web/test/queue-media.js";
export function recoveryRequired(base = process.env.PARITY_BASE) {
  const hasRecovery = (source) => Object.values(recoveryCases).some((label) => source.includes(label));
  if (base) {
    assert(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base), "Expected a full PARITY_BASE commit ID");
    const result = spawnSync("git", ["cat-file", "blob", base + ":" + queueSource], { encoding: "utf8" });
    assert.equal(result.status, 0, "Cannot read queue-media.js from PARITY_BASE");
    if (hasRecovery(result.stdout)) return true;
  }
  return hasRecovery(readFileSync(queueSource, "utf8"));
}

// Save the browser run when an entire scenario is missing from this composition.
// Source labels cannot prove execution. checkPages still requires each separate live result.
function checkSource(recovery) {
  const source = readFileSync(queueSource, "utf8");
  const required = recovery ? { ...queueCases, ...recoveryCases } : queueCases;
  const missing = Object.entries(required).filter(([, title]) => !source.includes(title));
  if (missing.length) {
    const ids = missing.map(([id]) => id).join(", ");
    throw new Error(`Missing queue-media.js scenarios: ${ids}. Check the SDK core and its matching tests before running browsers.`);
  }
}

function checkPages(logs, recovery) {
  const seen = new Set();
  for (const [message] of logs) {
    const label = /^# ([\w.-]+)\n/.exec(message)?.[1];
    const counts = /\nALL PASSED \(([1-9]\d*)(?:\/([1-9]\d*))? [a-z ]*checks?\)\s*$/.exec(message);
    assert(label && counts && (!counts[2] || counts[1] === counts[2]), `Incomplete Chrome page: ${label}`);
    assert(!/^FAIL(?:ED)?(?:[: ]|$)/m.test(message), `Failed Chrome page: ${label}`);
    assert(!seen.has(label), `Duplicate Chrome page: ${label}`);
    if (label === "queue-media.js") {
      const lines = message.split(/\r?\n/);
      const required = recovery ? { ...queueCases, ...recoveryCases } : queueCases;
      for (const [id, title] of Object.entries(required))
        single(
          lines.filter(line => line === "PASS " + title),
          label + " scenario " + id,
        );
    }
    seen.add(label);
  }
  for (const page of pages) assert(seen.has(page), `Missing Chrome page: ${page}`);
  return seen.size;
}

function checkBrowsers(records, cases, name) {
  const { file, launches } = runner(records, name);
  const multi = acrossBrowsers.includes(name);
  const labels = browser =>
    cases
      .filter(c => c.file === file && c.name.startsWith(browser + ": "))
      .map(c => c.name.slice(browser.length + 2))
      .sort();
  for (const browser of multi ? browsers : ["chrome"]) {
    assert(launches.includes(browser), `No Playwright ${browser} launch in ${file}`);
    if (!multi) continue;
    const actual = labels(browser);
    assert(actual.length && new Set(actual).size === actual.length, `Missing or duplicate ${browser} cases in ${file}`);
    // page-focus exercises touch only in the two engines that support it.
    const mouseOnly = name === "page-focus" && browser === "firefox";
    if (name === "page-focus") {
      assert(
        actual.some(label => label.endsWith("with a mouse")),
        "Missing mouse focus check in " + browser,
      );
      if (!mouseOnly)
        assert(
          actual.some(label => label.endsWith("with a finger")),
          "Missing touch focus check in " + browser,
        );
    }
    for (const title of engineCases[name] ?? []) assert(actual.includes(title), `Missing ${browser} scenario in ${file}: ${title}`);
    const expected = labels("chrome").filter(label => !mouseOnly || !label.endsWith("with a finger"));
    assert.deepEqual(actual, expected, `Unequal ${browser} coverage in ${file}`);
  }
}

function checkNode(records) {
  const summaries = records.flatMap(record => record.summaries ?? []);
  const cases = records.flatMap(record => record.cases ?? []);
  for (const s of summaries) {
    assert(
      s.success && s.tests > 0 && s.passed === s.tests && !s.skipped && !s.todo && !s.failed && !s.cancelled,
      `Failed, skipped or empty test suite: ${s.file ?? "node --test"}`,
    );
  }
  for (const file of nodeFiles) {
    const summary = single(
      summaries.filter(s => s.file === file),
      `node:test summary for ${file}`,
    );
    assert.equal(cases.filter(c => c.file === file).length, summary.passed, `Missing passing cases in ${file}`);
  }
  for (const name of [...chromeTests, ...acrossBrowsers]) checkBrowsers(records, cases, name);
  return cases.length;
}

function checkOverlay(records, recovery, split) {
  const direct = runner(records, "run");
  assert(direct.launches.includes("direct"), "Chrome did not run the overlay pages");
  if (split) assert.deepEqual(direct.launches, ["direct", "direct"], "Expected two Chrome profiles");
  return checkPages(direct.logs, recovery);
}

export function checkWeb(records, recovery = recoveryRequired()) {
  const cases = checkNode(records);
  const count = checkOverlay(records, recovery);
  return `${cases} Node cases and ${count} Chrome pages passed. Playwright covered Chrome, Firefox and WebKit.`;
}

export function checkSealed(records) {
  const { launches, logs } = runner(records, "run-sealed");
  for (const browser of browsers) {
    const rows = logs.filter(([name]) => name === browser);
    assert(launches.filter(name => name === browser).length >= 2, `Missing ${browser} launch or restart`);
    const [, version, result] = single(
      rows.filter(row => row.length === 3),
      `${browser} sealed result`,
    );
    assert(version && Number.isSafeInteger(result.checks) && result.checks > 0, `Empty ${browser} sealed result`);
    assert(
      result.wire?.asserted > 0 && result.backend === (browser === "chrome" ? "native" : "noble"),
      `Incomplete ${browser} sealed result`,
    );
    assert.deepEqual(rows.slice(1), [[browser, "restart passed"]], `Missing ${browser} persistence check`);
  }
  const resume = runner(records, "resume");
  assert(resume.launches.includes("webkit"), "WebKit did not run the resume test");
  assert.deepEqual(resume.logs, [["PASS pending enrolment resumes after reload without another device registration"]]);
  return "Sealed checks and restarts passed in all three browsers. WebKit resumed enrolment.";
}

const builds = ["web/build.mjs", "web/build-worker.mjs"];

function execute(command, args, options = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("close", (code, signal) =>
      code === 0 ? accept() : reject(new Error(`${command} ${args.join(" ")} failed (${signal ?? code})`)),
    );
  });
}

async function run(args, env, prepare = false) {
  const dir = mkdtempSync(join(tmpdir(), "wink-web-suite-"));
  try {
    await execute("npm", args, { cwd: "web", env: { ...env, WINK_WEB_EVIDENCE: dir } });
    const records = readdirSync(dir).map(name => JSON.parse(readFileSync(join(dir, name), "utf8")));
    for (const file of builds) {
      const attempts = records.filter(record => record.file === file);
      if (prepare) {
        assert(attempts.length, `Missing npm pretest build: ${file}`);
        assert.equal(single(attempts, file).status, 0, `Failed npm pretest build: ${file}`);
      } else assert.equal(attempts.length, 0, `Unexpected rebuild during ${args.join(" ")}: ${file}`);
    }
    return records;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function hosts(env, withBrowser) {
  const { scripts } = JSON.parse(readFileSync("web/package.json", "utf8"));
  assert.equal(scripts["pretest:sealed"], scripts.pretest, "Sealed tests need a separate preparation step");
  assert(!scripts["posttest:sealed"], "Cannot skip a sealed posttest");
  const workspaces = readdirSync("web/packages", { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== "web")
    .flatMap(entry => ["-w", "packages/" + entry.name]);
  assert(workspaces.length, "Missing web adapter workspaces");
  const adapters = await run(["test", ...workspaces], env);
  const tests = await run(["run", "test:node", "-w", "@trywink/web"], env);
  const sealed = await run(["run", "test:sealed", "--ignore-scripts"], env);
  // browser.mjs checks its own summaries and images. Do not inject npm's node:test reporter into it.
  if (withBrowser) {
    await execute(process.execPath, ["--test", "scripts/parity/browser/next-production.test.mjs"]);
    await execute(process.execPath, ["scripts/parity/browser.mjs"]);
  }
  const count = checkNode([...adapters, ...tests]);
  console.log(`${count} Node cases passed. Playwright covered Chrome, Firefox and WebKit.`);
  console.log(checkSealed(sealed));
}

async function overlay(env, recovery, split) {
  const records = await run(["run", "test:overlay", "-w", "@trywink/web"], env);
  assert.equal(single(records, "overlay receipt").file, "web/test/run.mjs");
  const count = checkOverlay(records, recovery, split);
  console.log(`${count} Chrome pages passed.`);
}

async function main() {
  const mode = process.argv[2];
  assert(
    process.argv.length === 2 || (process.argv.length === 3 && ["--preflight", "--with-browser", "--hosts", "--overlay"].includes(mode)),
    "Usage: node scripts/parity/web-suite.mjs [--preflight|--with-browser|--hosts|--overlay]",
  );
  const recovery = recoveryRequired();
  checkSource(recovery);
  if (mode === "--preflight") {
    console.log("Queue scenario labels present. Browser execution is still required.");
    return;
  }
  const env = {
    ...process.env,
    WINK_WEB_PACKAGES: resolve("web/packages"),
    NODE_OPTIONS: [
      `--import=${import.meta.url}`,
      "--test-reporter=spec",
      "--test-reporter-destination=stdout",
      `--test-reporter=${import.meta.url}`,
      "--test-reporter-destination=stdout",
    ].join(" "),
  };
  if (mode !== "--overlay") await checkEngines(env);
  // Finish all writes before any tests read wink.js, its worker and the sealed bundle.
  await run(["run", "pretest"], env, true);
  env.WINK_WEB_PREBUILT = "1";
  if (mode === "--hosts") return hosts(env, true);
  if (mode === "--overlay") return overlay(env, recovery, true);
  const results = await Promise.allSettled([hosts(env, mode === "--with-browser"), overlay(env, recovery, false)]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

async function checkEngines(env) {
  const { chromium, firefox, webkit } = createRequire(resolve("web/package.json"))("playwright");
  env.WINK_WEB_FIREFOX = firefox.executablePath();
  env.WINK_WEB_WEBKIT = webkit.executablePath();
  for (const path of [env.WINK_WEB_FIREFOX, env.WINK_WEB_WEBKIT]) accessSync(path, constants.X_OK);
  // Some tests bind their HTTP server before launch and only register cleanup after launch succeeds.
  // A missing browser must fail before those tests can leave a server running.
  const required = [
    [chromium, { channel: "chrome" }],
    [firefox, {}],
    [webkit, {}],
  ];
  if (env.CHROME) required.push([chromium, { executablePath: env.CHROME }]);
  for (const [engine, options] of required) {
    const browser = await engine.launch(options);
    await browser.close();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`Web suite failed: ${error.message}`);
    process.exitCode = 1;
  }
} else if (evidence && process.argv[1]) observe(fileName(process.argv[1]));
