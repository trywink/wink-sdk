import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const passing = 'import { test } from "node:test"; test("real case", () => {});';

function launch(t, list, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "wink adapters "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "scripts/parity");
  mkdirSync(folder, { recursive: true });
  copyFileSync(new URL("./adapters.mjs", import.meta.url), join(folder, "adapters.mjs"));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(folder, name + ".mjs"), source);
  writeFileSync(join(root, "runners"), list);
  const result = spawnSync(process.execPath, ["scripts/parity/adapters.mjs", "runners"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, HOME: root, NODE_TEST_CONTEXT: undefined },
    timeout: 15000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function rejected(result, message) {
  assert.notEqual(result.status, 0, "Unexpected pass: " + result.stdout);
  assert.match(result.stderr, message);
}

test("an empty plan runs no adapters", t => {
  const result = launch(t, "");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Only Apple and web/);
});

test("each new family gets its own test results, including grouped cases", t => {
  const result = launch(t, "future-2\nother\n", {
    "future-2": passing,
    other: 'import { describe, it } from "node:test"; describe("suite", () => { it("one", () => {}); it("two", () => {}); });',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /future-2 1 tests? passed/);
  assert.match(result.stdout, /other 2 tests passed/);
});

test("existing CLI suites run with the right arguments and propagate failures", t => {
  const files = { android: 'console.log("android", process.argv.length);', engines: "console.log(process.argv.slice(2).join());" };
  const result = launch(t, "android\nunity\nunreal\n", files);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["android 2", "unity", "unreal"]);
  rejected(launch(t, "unity\n", { engines: 'throw Error("broken engine")' }), /broken engine/);
});

test("a missing adapter cannot borrow an earlier family's pass", t => {
  rejected(launch(t, "future\nmissing\n", { future: passing }), /missing/);
});

test("a clean exit or a passing file placeholder cannot replace a registered test", t => {
  for (const source of [
    "",
    'console.log("1 test passed");',
    "process.exit(0);",
    'import { describe } from "node:test"; describe("empty");',
  ]) {
    rejected(launch(t, "future\n", { future: source }), /Missing test results for future/);
  }
});

test("every registered test must have a name", t => {
  for (const extra of ["test(() => {});", 'test("  ", () => {});']) {
    rejected(launch(t, "future\n", { future: passing + extra }), /Unnamed case in future/);
  }
});

test("one skipped or pending case invalidates a suite even with an empty reason", t => {
  for (const extra of ['test.skip("skipped");', 'test.todo("later");', 'test("a", t => t.skip(""));', 'test("b", t => t.todo(""));']) {
    rejected(launch(t, "future\n", { future: passing + extra }), /Skipped or pending case in future/);
  }
});

test("a failing family reports the original error even after an earlier family passed", t => {
  const result = launch(t, "stable\nfuture\n", {
    stable: passing,
    future: passing + 'test("another", () => { throw Error("wrong result"); });',
  });
  assert.match(result.stdout, /stable 1 test passed/);
  rejected(result, /future/);
  assert.match(result.stderr, /wrong result/);
});

test("invalid or duplicate families are rejected before starting any suite", t => {
  const files = { android: 'console.log("started");' };
  const invalid = ["../future", "a/b", "Example", "3rd", "a--b", "trailing-", "spaces ", "", "adapters", "browser", "engines", "web-suite"];
  for (const name of [...invalid, "apple", "web", "android"]) {
    const result = launch(t, "android\n" + name + "\n", files);
    rejected(result, name === "android" ? /Duplicate SDK runner/ : /Invalid SDK runner/);
    assert.equal(result.stdout, "");
  }
});
