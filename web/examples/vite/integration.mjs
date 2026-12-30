const scriptPath = "/__wink/wink.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build, createServer } from "vite";

test("Vite builds clean HTML and injects only on the dev server", async () => {
  const root = import.meta.dirname;
  const built = await build({ root, build: { write: false } });
  const files = [built].flat().flatMap(result => result.output);
  assert.ok(files.some(file => file.fileName === "index.html"));
  for (const file of files) {
    assert.doesNotMatch(file.fileName + String(file.code ?? file.source), /wink/i);
  }
  process.env.WINK_CLOUD_URL = "https://cloud.example";
  const server = await createServer({
    root,
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const html = await server.transformIndexHtml("/", await readFile(root + "/index.html", "utf8"));
    assert.equal(html.split(scriptPath).length, 2);
    const body = await new Promise((resolve, reject) => {
      server.middlewares(
        { url: scriptPath, method: "GET", headers: { host: "localhost" } },
        { setHeader() {}, getHeader() {}, end: resolve },
        reject,
      );
    });
    assert.match(body, /;window\.Wink\.start\(\{"cloud":"https:\/\/cloud\.example","project":"[0-9a-f]{16}"\}\);\n$/);
  } finally {
    await server.close();
  }
});
