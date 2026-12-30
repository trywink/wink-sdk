// Run after npm ci in web/ and scripts/parity/browser/ and a single npm run build -w @trywink/web in web/.
// Node 24.7+, Chrome or CHROME=<executable>. No relay or authenticated browser profile.
import assert from "node:assert/strict";
import { compareOverlay } from "./browser/visual.mjs";
import { run } from "node:test";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("./browser/cases.mjs", import.meta.url));
const required = ["html", "next-app", "next-pages", "vite"];
const passed = [];
const failures = [];
const summaries = [];

// Node reports skipped and TODO cases as passing events and may exit successfully even if no example ran.
for await (const { type, data } of run({ files: [file] })) {
  if (type === "test:stdout") process.stdout.write(data.message);
  if (type === "test:stderr") process.stderr.write(data.message);
  if (type === "test:summary") summaries.push(data);
  if (type === "test:fail") failures.push(new Error(data.name, { cause: data.details.error }));
  if (type !== "test:pass") continue;
  const omitted = data.skip !== undefined || data.todo !== undefined;
  if (omitted || data.file !== file || data.nesting !== 0 || data.details.type !== "test") {
    failures.push(new Error("Unverified browser example: " + data.name));
    continue;
  }
  passed.push(data.name);
}

if (failures.length) throw new AggregateError(failures, "Not all browser examples passed");
assert.equal(summaries.length, 2, "Expected both a file summary and a total.");
assert.deepEqual(passed.sort(), required, "Each required browser example must pass exactly once.");
for (const source of [file, undefined]) {
  const result = summaries.find(summary => summary.file === source);
  assert.ok(result?.success, "Missing or unsuccessful browser summary for " + (source ?? "the full run"));
  for (const count of ["tests", "passed", "topLevel"]) assert.equal(result.counts[count], required.length, count);
  for (const count of ["failed", "cancelled", "skipped", "todo"]) assert.equal(result.counts[count], 0, count);
}
await compareOverlay("web");
console.log(`Browser parity: ${passed.length}/${required.length} passed (${passed.join(", ")}).`);
