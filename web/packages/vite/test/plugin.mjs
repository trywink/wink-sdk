import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import wink from "@trywink/vite";

test("build and preview have no server or tag", () => {
  const plugin = wink();
  assert.equal(plugin.apply, "serve");
  assert.equal(plugin.configurePreviewServer, undefined);
  assert.equal(plugin.transformIndexHtml("", {}), undefined);
});

test("development injects a single script configured with the Cloud origin and the project", async () => {
  const plugin = wink({ cloud: "https://cloud.example" });
  let handle;
  const server = {
    config: { root: "/work/shop" },
    middlewares: {
      use(fn) {
        handle = fn;
      },
    },
  };
  await plugin.configureServer(server);
  const src = "/__wink/wink.js";
  assert.deepEqual(plugin.transformIndexHtml("", { server }), [{ tag: "script", attrs: { defer: true, src }, injectTo: "head" }]);
  assert.equal(plugin.transformIndexHtml("", {}), undefined);
  const request = url =>
    new Promise((resolve, reject) =>
      handle({ url, method: "GET" }, { setHeader() {}, end: resolve }, error => (error ? reject(error) : resolve())),
    );
  const project = async () => {
    const script = await request(src);
    assert.ok(!script.includes("/work/"), "no local path reaches the browser");
    return /;window\.Wink\.start\(\{"cloud":"https:\/\/cloud\.example","project":"([0-9a-f]{16})"\}\);\n$/.exec(script)[1];
  };
  const shop = await project();
  await plugin.configureServer({ ...server, config: { root: "/work/blog" } });
  assert.notEqual(await project(), shop);
  for (const root of ["/work/blog", "/elsewhere/blog"]) {
    const named = wink({ cloud: "https://cloud.example", project: "/work/shop" });
    await named.configureServer({ ...server, config: { root } });
    assert.equal(await project(), shop, "the option fixes the project wherever its folder is");
  }
  assert.equal(await request("/other"), undefined);
});

test("it goes to Wink Cloud unless the project names a server of its own; a wrong address is an error", async t => {
  const old = process.env.WINK_CLOUD_URL;
  t.after(() => {
    if (old === undefined) delete process.env.WINK_CLOUD_URL;
    else process.env.WINK_CLOUD_URL = old;
  });
  const { createServer } = await import("vite");
  const root = mkdtempSync(join(tmpdir(), "wink-vite-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>shop</title>");
  const start = async options => {
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [wink(options)],
      server: { host: "127.0.0.1", port: 0, hmr: false },
      optimizeDeps: { noDiscovery: true },
    });
    await server.listen();
    try {
      const read = async path => (await fetch(new URL(path, server.resolvedUrls.local[0]))).text();
      assert.ok((await read("/")).includes("/__wink/wink.js"));
      return /Wink\.start\(\{"cloud":"([^"]+)"/.exec(await read("/__wink/wink.js"))[1];
    } finally {
      await server.close();
    }
  };
  for (const value of [undefined, ""]) {
    if (value === undefined) delete process.env.WINK_CLOUD_URL;
    else process.env.WINK_CLOUD_URL = value;
    assert.equal(await start(), "https://cloud.trywink.dev");
  }
  process.env.WINK_CLOUD_URL = "http://cloud.example";
  await assert.rejects(start(), /WINK_CLOUD_URL/);
  process.env.WINK_CLOUD_URL = "https://cloud.example";
  assert.equal(await start(), "https://cloud.example");
});
