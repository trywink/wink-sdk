import { chromium, firefox, webkit } from "playwright";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { disposableHome } from "./disposable-home.mjs";
import { thawed } from "../../../../scripts/sealed-vectors/frozen.mjs";

// The browsers do not use every value of the files, so an altered one can pass them: they are the frozen ones first.
const changed = thawed(fileURLToPath(new URL("../../../../docs/vectors/sealed-1", import.meta.url)));
if (changed.length) throw new Error("Not as frozen: " + changed.join(", ") + ". See docs/SEALED-FORMAT.md#test-vectors.");
const vectors = {};
for (const name of ["keys", "primitives", "files", "envelopes", "pairing", "readers", "refusals"]) {
  vectors[name] = JSON.parse(await readFile(new URL("../../../../docs/vectors/sealed-1/" + name + ".json", import.meta.url)));
}

const { outputFiles } = await build({
  entryPoints: [join(import.meta.dirname, "sealed.mjs")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "tests",
});
const server = createServer((_req, res) => res.end("<!doctype html><title>Sealed</title>"));
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const home = await disposableHome("wink-sealed");
const { root, env } = home;

// A browser that waits for something nobody will give it is a failure, not a wait.
const within = (seconds, what, work) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what}: no answer in ${seconds} s`)), seconds * 1000);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

try {
  await home.prepare();
  for (const [name, engine] of Object.entries({ chrome: chromium, firefox, webkit })) {
    const dir = join(root, name);
    const restart = !process.argv.includes("--vectors-only");
    let first;
    for (let run = 0; run < (restart ? 2 : 1); run++) {
      const ctx = await engine.launchPersistentContext(dir, {
        headless: true,
        ...(name === "chrome" ? { channel: "chrome" } : {}),
        env,
      });
      try {
        const page = ctx.pages()[0] || (await ctx.newPage());
        await page.goto("http://127.0.0.1:" + server.address().port);
        await page.addScriptTag({ content: outputFiles[0].text });
        if (!run) {
          const result = await page.evaluate(v => tests.test(v), vectors);
          console.log(name, ctx.browser().version(), result);
          if (result.backend !== (name === "chrome" ? "native" : "noble")) throw new Error("unexpected backend");
        }
        if (restart) {
          const current = await within(
            60,
            name + " storage",
            page.evaluate(() => tests.persistence()),
          );
          if (run && first !== current) throw new Error("identity changed on restart");
          if (run) console.log(name, "restart passed");
          first = current;
        } else console.log(name, "storage explicitly skipped");
      } finally {
        await ctx.close();
      }
    }
  }
} finally {
  server.close();
  await home.remove();
}
