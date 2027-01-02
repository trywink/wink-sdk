import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkSealed, checkWeb as verifyWeb, recoveryRequired } from "./web-suite.mjs";

// Synthetic records model the older checkout unless a test explicitly adds the recovery sequence.
const checkWeb = (records, recovery = false) => verifyWeb(records, recovery);
const engines = ["chrome", "firefox", "webkit"];
const file = name => `web/test/${name}.mjs`;
const run = (name, launches, logs = []) => ({ file: file(name), launches, logs, status: 0 });

const queue = [
  "a lost POST replays A before the file edit sends B, even with identical file metadata",
  "one retry preserves the channel, thread, first option, text and media",
  "the replacement appears once without a duplicate failed bubble or stale retry button",
  "once it can go, the conversation goes in order",
];
const recovery = [
  "a retry deadline cannot wake a hidden page",
  "a resting page cannot drain replies using the previous connection",
  "reaching the relay still waits for the computer to confirm it is back",
  "the queue respects the relay send interval",
  "only the refused reply retries, after the deadline",
  "reconnecting sends each reply once, in order, including both answers",
];
const queueLog = titles => [
  "# queue-media.js\n" + titles.map(title => "PASS " + title + "\n").join("") + `ALL PASSED (${titles.length} checks)\n`,
];

function web() {
  const ordinary = "dev-server origin voice-note keyboard two-tabs viewer direction local-page conversation-room markdown".split(" ");
  const multi = ["page-focus", "one-tag", "strict-page"];
  const chrome = ordinary.map(name => run(name, ["chrome"]));
  const cross = multi.map(name => run(name, [...engines]));
  const labels = [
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
    "panel.js-rename",
    "panel.js-twoTabs",
    "panel.js-launchFails",
    "panel.js-revoked",
    "panel.js-otherDevice",
    "panel.js-newPairing",
    "panel.js-pastReset",
    "panel.js-anotherDay",
    "panel.js-inbox",
    "panel.js-storageFull",
    "panel.js-damaged",
    "window-region.js-found",
    "window-region.js-again",
    "window-region.js-refused",
  ];
  const pages = run(
    "run",
    ["direct"],
    labels.map(name => (name === "queue-media.js" ? queueLog(queue) : [`# ${name}\nALL PASSED (1 region capture check)\n`])),
  );
  const cases = ["next/test/adapter.mjs", "vite/test/plugin.mjs", file("transport-unit"), ...ordinary.map(file)].map(file => ({
    file,
    name: "a case",
  }));
  for (const name of multi) {
    for (const engine of engines) {
      cases.push({ file: file(name), name: engine + ": with a mouse" });
      if (engine !== "firefox" || name !== "page-focus") cases.push({ file: file(name), name: engine + ": with a finger" });
    }
  }
  for (const [name, titles] of Object.entries({
    "strict-page": [
      "a nonce alone",
      "a nonce, strict-dynamic and Trusted Types",
      "its own files alone",
      "what the page stops is said once, with what to add",
    ],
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
  }))
    for (const engine of engines) for (const title of titles) cases.push({ file: file(name), name: engine + ": " + title });
  const summaries = [...new Set(cases.map(item => item.file))].map(file => {
    const tests = cases.filter(item => item.file === file).length;
    return { file, tests, passed: tests, success: true };
  });
  return { records: [{ cases, summaries }, ...chrome, ...cross, pages], cases, summaries, pages, cross };
}

function sealed() {
  const rows = engines.flatMap(engine => [
    [engine, "1.0", { checks: 2, backend: engine === "chrome" ? "native" : "noble", wire: { asserted: 1, skipped: 3 } }],
    [engine, "restart passed"],
  ]);
  const resume = [["PASS pending enrolment resumes after reload without another device registration"]];
  return [run("run-sealed", [...engines, ...engines], rows), run("resume", ["webkit"], resume)];
}

test("all web suites, including Firefox's mouse-only focus coverage, can pass with varying case counts", () => {
  const { records, cases, summaries, pages } = web();
  pages.logs[0] = ["# transport.js\nPASS example\nALL PASSED (3/3 checks)\n"];
  assert.match(checkWeb(records), /Chrome pages passed/);
  cases.push({ file: summaries[0].file, name: "a new case" });
  summaries[0].tests++;
  summaries[0].passed++;
  assert.match(checkWeb(records), /Chrome pages passed/);
});

test("no node:test evidence, missing files, duplicate runs and empty files cannot pass", () => {
  assert.throws(() => checkWeb([]), /node:test/);
  for (const change of [
    summaries => summaries.splice(0, 1),
    summaries => summaries.splice(1, 1),
    summaries => summaries.splice(2, 1),
    summaries => summaries.push(summaries[0]),
    summaries => Object.assign(summaries[0], { tests: 0, passed: 0 }),
    summaries => summaries[0].passed++,
  ]) {
    const { records, summaries } = web();
    change(summaries);
    assert.throws(() => checkWeb(records));
  }
});

test("even one skip, todo, failure or cancellation invalidates an otherwise green run", () => {
  for (const field of ["skipped", "todo", "failed", "cancelled"]) {
    const { records, summaries } = web();
    summaries[0][field] = 1;
    assert.throws(() => checkWeb(records), /Failed, skipped or empty/);
  }
});

test("the reporter never counts a skipped or pending event with an empty reason", t => {
  const root = mkdtempSync(join(tmpdir(), "web-events-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const reporterURL = new URL("./web-suite.mjs", import.meta.url).href;
  const script = `
    import reporter from ${JSON.stringify(reporterURL)};
    const data = { file: process.env.WINK_WEB_PACKAGES + "/test.mjs", name: "passed", details: { type: "test" } };
    const events = [{}, { skip: "" }, { todo: "" }].map(flags => ({ type: "test:pass", data: { ...data, ...flags } }));
    for await (const line of reporter(events)) process.stdout.write(line);
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: root,
    encoding: "utf8",
    env: { HOME: root, WINK_WEB_PACKAGES: root, WINK_WEB_EVIDENCE: root },
  });
  assert.equal(result.status, 0, result.stderr);
  const record = JSON.parse(readFileSync(join(root, readdirSync(root)[0]), "utf8"));
  assert.deepEqual(record.cases, [{ file: "test.mjs", name: "passed" }]);
});

test("matching case titles do not prove that Playwright launched the named browser in each file", () => {
  for (const engine of engines) {
    const { records, cross } = web();
    cross[1].launches = cross[1].launches.filter(name => name !== engine);
    assert.throws(() => checkWeb(records), new RegExp("No Playwright " + engine));
  }
  const { records } = web();
  records.find(record => record.file === file("viewer")).launches = [];
  assert.throws(() => checkWeb(records), /No Playwright chrome/);
});

test("a launched engine cannot borrow a different engine's results or duplicate one case", () => {
  for (const replacement of ["chrome: with a mouse", "webkit: with a finger", "webkit: another test"]) {
    const { records, cases } = web();
    cases.find(c => c.file === file("one-tag") && c.name === "webkit: with a mouse").name = replacement;
    assert.throws(() => checkWeb(records), /duplicate|Unequal/);
  }
});

test("losing a focus input method on every capable browser still fails", () => {
  for (const suffix of ["with a finger", "with a mouse"]) {
    const { records, cases, summaries } = web();
    const focus = file("page-focus");
    for (let i = cases.length - 1; i >= 0; i--) {
      if (cases[i].file === focus && cases[i].name.endsWith(suffix)) cases.splice(i, 1);
    }
    const summary = summaries.find(s => s.file === focus);
    summary.tests = summary.passed = cases.filter(c => c.file === focus).length;
    assert.throws(() => checkWeb(records), /Missing (touch|mouse) focus check/);
  }
});

test("each direct Chrome page and scenario needs one complete, nonempty result", () => {
  for (const change of [
    page => page.launches.pop(),
    page => page.logs.splice(-1),
    page => page.logs.push(page.logs[0]),
    page => (page.logs[0] = ["# transport.js\nALL PASSED (0 checks)"]),
    page => (page.logs[0] = ["# transport.js\nALL PASSED (1/2 checks)"]),
    page => (page.logs[0] = ["# transport.js\nFAIL broken\nALL PASSED (1 check)"]),
  ]) {
    const { records, pages } = web();
    change(pages);
    assert.throws(() => checkWeb(records));
  }
});

test("sealed browser checks require every result, real restart and a separate successful WebKit resume", () => {
  assert.match(checkSealed(sealed()), /WebKit resumed/);
  for (const change of [
    rows => rows.shift(),
    rows => rows.pop(),
    rows => rows[0].launches.pop(),
    rows => rows[0].logs.splice(2, 2),
    rows => rows[0].logs.push(rows[0].logs[0]),
    rows => (rows[0].logs[0][2].checks = 0),
    rows => (rows[0].logs[2][2].wire.asserted = 0),
    rows => (rows[0].logs[3][1] = "storage explicitly skipped"),
    rows => (rows[1].launches = ["chrome"]),
    rows => (rows[1].logs = []),
    rows => (rows[1].status = 1),
  ]) {
    const rows = sealed();
    change(rows);
    assert.throws(() => checkSealed(rows));
  }
});

test("the preloader preserves structured results before Node formats console.log arguments", t => {
  const root = mkdtempSync(join(tmpdir(), "web-reporter-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const reports = join(root, "reports");
  mkdirSync(reports);
  mkdirSync(join(root, "web/test"), { recursive: true });
  const entry = join(root, file("run-sealed"));
  writeFileSync(entry, 'console.log("chrome", "1.2.3", {checks: 4}); console.log("chrome", "restart passed");');
  const result = spawnSync(process.execPath, ["--import", join(import.meta.dirname, "web-suite.mjs"), entry], {
    cwd: root,
    encoding: "utf8",
    env: { HOME: root, WINK_WEB_PACKAGES: root, WINK_WEB_EVIDENCE: reports },
  });
  assert.equal(result.status, 0, result.stderr);
  const record = JSON.parse(readFileSync(join(reports, readdirSync(reports)[0]), "utf8"));
  assert.deepEqual(record.logs, [
    ["chrome", "1.2.3", { checks: 4 }],
    ["chrome", "restart passed"],
  ]);
});

test("the CLI rejects missing browsers, npm errors, empty runs and omissions in real node:test reports", t => {
  const root = mkdtempSync(join(tmpdir(), "web-gate-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const web = join(root, "web");
  mkdirSync(join(web, "packages/web/test"), { recursive: true });
  writeFileSync(join(web, "packages/web/test/queue-media.js"), queue.join("\n"));
  const mock = join(web, "node_modules/playwright");
  mkdirSync(mock, { recursive: true });
  writeFileSync(
    join(mock, "index.js"),
    `
    const launch = async options => {
      if (options.executablePath) throw Error("Missing Chrome override");
      if (process.env.NO_CHANNEL && options.channel === "chrome") throw Error("Missing Chrome channel");
      return { close() {} };
    };
    exports.chromium = { launch };
    exports.firefox = { launch, executablePath: () => process.execPath };
    exports.webkit = { launch, executablePath: () => process.env.MISSING || process.execPath };
  `,
  );
  const build = "node packages/web/build.mjs && node packages/web/build-worker.mjs";
  const noop = "node -e 'process.exit(0)'";
  for (const script of ["build", "build-worker"]) writeFileSync(join(web, "packages/web", script + ".mjs"), "");
  for (const name of ["next", "vite", "web"]) {
    const folder = join(web, "packages", name);
    mkdirSync(folder, { recursive: true });
    const scripts = { test: noop, "test:node": noop, "test:overlay": noop };
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "@trywink/" + name, scripts }));
  }
  function reject(script, expected, extra = {}, prepare = build, args = []) {
    const scripts = { pretest: prepare, "pretest:sealed": prepare, "test:sealed": noop };
    writeFileSync(join(web, "package.json"), JSON.stringify({ private: true, workspaces: ["packages/*"], scripts }));
    writeFileSync(join(web, "packages/next/package.json"), JSON.stringify({ name: "@trywink/next", scripts: { test: script } }));
    const result = spawnSync(process.execPath, [join(import.meta.dirname, "web-suite.mjs"), ...args], {
      cwd: root,
      encoding: "utf8",
      env: { HOME: root, PATH: process.env.PATH, TMPDIR: root, ...extra },
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, expected);
  }
  reject("node -e 'process.exit(0)'", /missing-webkit/, { MISSING: join(root, "missing-webkit") });
  reject("node -e 'process.exit(0)'", /Missing Chrome channel/, { NO_CHANNEL: "1" });
  reject("node -e 'process.exit(0)'", /Missing Chrome override/, { CHROME: join(root, "missing-chrome") });
  reject("node -e 'process.exit(7)'", /npm test .*failed/);
  reject(noop, /Missing npm pretest build/, {}, "node -e 'console.log(\"ALL PASSED (1000 checks)\")'");
  reject(noop, /Missing npm pretest build: web\/build-worker/, {}, "node packages/web/build.mjs");
  reject(noop, /Expected one web\/build.mjs/, {}, build + " && node packages/web/build.mjs");
  reject("node ../web/build.mjs", /Unexpected rebuild/);
  const adapter = join(web, "packages/next/test/adapter.mjs");
  mkdirSync(join(web, "packages/next/test"), { recursive: true });
  const command = "node --test test/adapter.mjs";
  writeFileSync(adapter, "");
  reject(command, /node:test summary for next\/test\/adapter.mjs|empty test suite/);
  writeFileSync(adapter, 'import test from "node:test"; test.skip("not installed", () => {});');
  reject(command, /Failed, skipped or empty test suite/);
  writeFileSync(adapter, 'import test from "node:test"; test("real pass", () => {});');
  reject(command, /node:test summary for vite\/test\/plugin.mjs/);
  // Both consumers need the other to start. Their reports must never share a folder.
  const runtime = join(web, "packages/web");
  writeFileSync(join(runtime, "package.json"), JSON.stringify({
    name: "@trywink/web",
    scripts: { "test:node": "node wait.mjs node overlay", "test:overlay": "node wait.mjs overlay node" },
  }));
  writeFileSync(join(runtime, "wait.mjs"), `
    import { existsSync, readFileSync, writeFileSync } from "node:fs";
    import { setTimeout } from "node:timers/promises";
    const [mine, other] = process.argv.slice(2);
    writeFileSync(mine, process.env.WINK_WEB_EVIDENCE, {flag: "wx"});
    for (let i = 0; i < 100 && !existsSync(other); i++) await setTimeout(50);
    if (readFileSync(other, "utf8") === process.env.WINK_WEB_EVIDENCE) throw Error("shared reports");
  `);
  mkdirSync(join(root, "scripts/parity"), { recursive: true });
  const browserDir = join(root, "scripts/parity/browser");
  mkdirSync(browserDir, { recursive: true });
  const productionTest = join(browserDir, "next-production.test.mjs");
  writeFileSync(productionTest, 'import test from "node:test"; test("production import excluded", () => {});');
  writeFileSync(join(root, "scripts/parity/browser.mjs"), 'process.exit(process.env.WINK_WEB_EVIDENCE || process.env.NODE_OPTIONS ? 7 : 9)');
  reject(noop, /browser.mjs failed \(9\)/, {}, build, ["--with-browser"]);
  for (const consumer of ["node", "overlay"]) {
    const dir = readFileSync(join(runtime, consumer), "utf8");
    assert.throws(() => readdirSync(dir), { code: "ENOENT" });
  }

  // The host job must exercise the examples even without --with-browser. It must not
  // launch overlay tests, and still needs the two additional browser installations.
  const runtimeScripts = { "test:node": noop, "test:overlay": "node test/run.mjs" };
  writeFileSync(join(runtime, "package.json"), JSON.stringify({ name: "@trywink/web", scripts: runtimeScripts }));
  const launch = join(runtime, "test/run.mjs");
  const marker = join(runtime, "overlay-launched");
  writeFileSync(launch, `
    import { writeFileSync } from "node:fs";
    import { spawn } from "node:child_process";
    writeFileSync("overlay-launched", "");
    for (let i = 0; i < Number(process.env.PROFILES); i++)
      spawn(process.execPath, ["-e", "", "--", "--remote-debugging-port=0"]);
  `);
  const missing = { MISSING: join(root, "missing-webkit") };
  reject(noop, /missing-webkit/, missing, build, ["--hosts"]);
  writeFileSync(productionTest, 'throw Error("production import retained")');
  reject(noop, /next-production\.test\.mjs failed \(1\)/, {}, build, ["--hosts"]);
  writeFileSync(productionTest, 'import test from "node:test"; test("production import excluded", () => {});');
  reject(noop, /browser.mjs failed \(9\)/, {}, build, ["--hosts"]);
  assert.throws(() => readFileSync(marker), { code: "ENOENT" });

  // Overlay may run with Chrome alone. Neither a single profile nor two empty
  // profiles can satisfy the separate gate, and it still needs its own build.
  const failAdapters = "node -e 'process.exit(7)'";
  reject(failAdapters, /Expected two Chrome profiles/, { ...missing, PROFILES: "1" }, build, ["--overlay"]);
  reject(failAdapters, /Missing Chrome page: transport.js/, { ...missing, PROFILES: "2" }, build, ["--overlay"]);
  reject(noop, /Missing npm pretest build/, missing, noop, ["--overlay"]);
  reject(noop, /Usage:/, {}, build, ["--hosts", "--overlay"]);

});

test("a green page cannot replace, duplicate or move a published queue check", () => {
  const { records, pages } = web();
  const index = pages.logs.findIndex(([message]) => message.startsWith("# queue-media.js\n"));
  assert.match(checkWeb(records, false), /Chrome pages passed/);
  assert.throws(() => checkWeb(records, true), /flow.hidden-reply-deadline/);
  const all = [...queue, ...recovery];
  pages.logs[index] = queueLog([...all, "new coverage"]);
  assert.match(checkWeb(records, true), /Chrome pages passed/);
  for (const title of all) {
    pages.logs[index] = queueLog(all.map(item => (item === title ? title + " replacement" : item)));
    pages.logs[0] = ["# transport.js\nPASS " + title + "\nALL PASSED (1 check)"];
    assert.throws(() => checkWeb(records, true), /queue-media.js scenario/);
    pages.logs[index] = queueLog([...all, title]);
    assert.throws(() => checkWeb(records, true), /found 2/);
  }
});

test("replacing the same scenario in every browser cannot preserve coverage", () => {
  for (const title of ["a nonce alone", "with a hash, and with the integrity of every file"]) {
    const { records, cases } = web();
    for (const item of cases) if (item.name.endsWith(": " + title)) item.name += " replacement";
    assert.throws(() => checkWeb(records), /Missing chrome scenario/);
  }
});

test("an invalid or unavailable trusted revision cannot fall back to the candidate", () => {
  assert.throws(() => recoveryRequired("HEAD"), /full PARITY_BASE/);
  assert.throws(() => recoveryRequired("0".repeat(40)), /Cannot read queue-media/);
});

test("published recovery cannot disappear even when both the candidate source and its green log omit it", t => {
  const root = mkdtempSync(join(tmpdir(), "web-recovery-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const path = "web/packages/web/test/queue-media.js";
  mkdirSync(join(root, "web/packages/web/test"), { recursive: true });
  const sha = "a".repeat(40);
  writeFileSync(
    join(root, "git"),
    `#!/bin/sh
[ "$*" = "cat-file blob ${sha}:${path}" ] || exit 1
printf '%s' "$BASE_SOURCE"
`,
    { mode: 0o700 },
  );
  const { records } = web();
  const script = `
    import { checkWeb } from ${JSON.stringify(new URL("./web-suite.mjs", import.meta.url).href)};
    checkWeb(${JSON.stringify(records)});
  `;
  function check(base, candidate) {
    writeFileSync(join(root, path), candidate);
    return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: root, PARITY_BASE: sha, BASE_SOURCE: base },
    });
  }
  const old = queue.join("\n");
  const current = [...queue, ...recovery].join("\n");
  const original = check(old, old);
  assert.equal(original.status, 0, original.stderr);
  for (const result of [check(current, old), check(old, current)]) {
    assert.equal(result.status, 1);
    assert.match(result.stderr, /flow.hidden-reply-deadline/);
  }
});

test("an incomplete queue suite stops before package installation or browser launch", t => {
  const root = mkdtempSync(join(tmpdir(), "web-preflight-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const path = "web/packages/web/test/queue-media.js";
  mkdirSync(join(root, "web/packages/web/test"), { recursive: true });
  const sha = "a".repeat(40);
  writeFileSync(
    join(root, "git"),
    `#!/bin/sh
[ "$*" = "cat-file blob ${sha}:${path}" ] || exit 1
printf '%s' "$BASE_SOURCE"
`,
    { mode: 0o700 },
  );
  const script = fileURLToPath(new URL("./web-suite.mjs", import.meta.url));
  function run(base, candidate, args = ["--preflight"]) {
    writeFileSync(join(root, path), candidate.join("\n"));
    return spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: root, PARITY_BASE: sha, BASE_SOURCE: base.join("\n") },
    });
  }
  const complete = [...queue, ...recovery];
  const partial = [...queue, ...recovery.slice(3)];
  for (const [base, candidate] of [
    [queue, queue],
    [queue, complete],
    [partial, complete],
    [complete, complete],
  ]) {
    const result = run(base, candidate);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /execution is still required/);
  }
  for (const args of [[], ["--preflight"]]) {
    for (const [base, candidate] of [
      [queue, partial],
      [complete, queue],
      [partial, partial],
    ]) {
      const result = run(base, candidate, args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /flow.hidden-reply-deadline, stale-connection, fresh-host/);
      assert.doesNotMatch(result.stderr, /playwright/i);
    }
  }
  for (const label of complete) {
    const result = run(
      complete,
      complete.filter((item) => item !== label),
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Missing queue-media.js scenarios/);
  }
  assert.equal(run(queue, queue, ["--preflight", "extra"]).status, 1);
});
