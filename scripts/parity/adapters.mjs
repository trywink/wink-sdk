// Run each registered integration in a separate process. Future suites use named node:test cases.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { run } from "node:test";

const reserved = new Set(["apple", "web", "adapters", "browser", "engines", "web-suite"]);
const [list] = process.argv.slice(2);
assert.equal(process.argv.length, 3, "Usage: node scripts/parity/adapters.mjs <runner-list>");
const names = readFileSync(list, "utf8").split(/\r?\n/);
if (names.at(-1) === "") names.pop();
assert.equal(new Set(names).size, names.length, "Duplicate SDK runner");

const suites = names.map(name => {
  assert(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) && !reserved.has(name), "Invalid SDK runner " + JSON.stringify(name));
  const engine = name === "unity" || name === "unreal";
  const file = "scripts/parity/" + (engine ? "engines" : name) + ".mjs";
  assert(statSync(file, { throwIfNoEntry: false })?.isFile(), "Missing SDK runner " + name);
  return { name, file, engine };
});

async function runTests(name, file) {
  const failures = [];
  let passed = 0;
  let suite;
  let total;
  for await (const { type, data } of run({ files: [file], concurrency: 1 })) {
    if (type === "test:fail") failures.push(data.details.error);
    if (type === "test:pass") {
      if (data.skip !== undefined || data.todo !== undefined) failures.push(Error("Skipped or pending case in " + name + ": " + data.name));
      else if (data.details.type === "test") {
        if (!data.name.trim() || data.name === "<anonymous>") failures.push(Error("Unnamed case in " + name));
        passed++;
      }
    }
    if (type === "test:summary") {
      if (!data.file) total = data;
      else if (resolve(data.file) === resolve(file)) suite = data;
    }
  }

  // Node also reports a passing file as one test when the script never registered a case.
  // Only a real suite produces its own summary in addition to the aggregate.
  if (failures.length) throw new AggregateError(failures, "SDK runner failed for " + name);
  const complete = result => result?.success && result.counts.tests === passed && result.counts.passed === passed;
  assert(passed > 0 && complete(suite) && complete(total), "Missing test results for " + name);
  console.log(name, passed, passed === 1 ? "test passed" : "tests passed");
}

for (const { name, file, engine } of suites) {
  if (engine || name === "android") execFileSync(process.execPath, engine ? [file, name] : [file], { stdio: "inherit" });
  else await runTests(name, file);
}
if (!names.length) console.log("No extra adapters in this checkout. Only Apple and web are in scope.");
