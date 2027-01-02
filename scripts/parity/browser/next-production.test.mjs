import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const { webpack } = createRequire(import.meta.url)("next/dist/compiled/webpack/webpack");
const examples = fileURLToPath(new URL("../../../web/examples/", import.meta.url));

for (const route of ["next-app/app/api/wink/[...asset]/route.js", "next-pages/pages/api/wink/[...asset].js"]) {
  test(route + " only imports the adapter in development", async t => {
    for (const mode of ["development", "production"]) {
      const path = await mkdtemp(join(tmpdir(), "wink-next-"));
      t.after(() => rm(path, { recursive: true, force: true }));
      const stats = await new Promise((resolve, reject) => {
        webpack({
          mode, target: "node20", entry: join(examples, route),
          output: { path, library: { type: "commonjs2" } },
          externals: { "@trywink/next": "module @trywink/next" },
          devtool: false, optimization: { minimize: false },
        }, (error, result) => error ? reject(error) : resolve(result));
      });
      assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
      const files = await readdir(path);
      const bundle = (await Promise.all(files.map(file => readFile(join(path, file), "utf8")))).join("\n");
      if (mode === "development") assert.match(bundle, /@trywink\/next/);
      else {
        assert.doesNotMatch(bundle, /@trywink\/next/);
        assert.match(bundle, /404/);
      }
    }
  });
}
