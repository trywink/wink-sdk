import test from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { winkDev, scriptPath } from "../dev-server.mjs";

async function request(middleware, url = scriptPath, method = "GET") {
  const headers = {};
  let body;
  await middleware(
    { url, method, headers: { host: "localhost", forwarded: "for=remote" } },
    {
      setHeader(k, v) {
        headers[k] = v;
      },
      end(data) {
        body = data;
      },
    },
    () => {
      body = "next";
    },
  );
  return { headers, body };
}

const cloud = "https://cloud.example";
test("uses only the public HTTPS origin from the environment and the project", async t => {
  const old = process.env.WINK_CLOUD_URL;
  t.after(() => {
    if (old === undefined) delete process.env.WINK_CLOUD_URL;
    else process.env.WINK_CLOUD_URL = old;
  });
  process.env.WINK_CLOUD_URL = cloud;
  const handler = winkDev({ channel: "ignored", token: "ignored" });
  const result = await request(handler);
  assert.match(result.body, /;window\.Wink\.start\(\{"cloud":"https:\/\/cloud\.example","project":"[0-9a-f]{16}"\}\);\n$/);
  assert.equal(result.headers["Cache-Control"], "private, no-store");
  assert.equal((await request(handler, scriptPath, "HEAD")).body, undefined);
  assert.equal((await request(handler, scriptPath, "POST")).body, "next");
  for (const path of ["config", "../package.json", "wink.js/../wink.js", "test/dev-server.mjs"])
    assert.equal((await request(handler, "/__wink/" + path)).body, "next");
});

test("rejects credentials, insecure origins, paths, query strings and empty options", () => {
  for (const cloud of [
    "",
    "http://cloud.example",
    "https://user@cloud.example",
    "https://cloud.example/path",
    "https://cloud.example?query",
    "https://cloud.example#fragment",
    "https://*.example",
    null,
  ])
    assert.throws(() => winkDev({ cloud }), /WINK_CLOUD_URL/);
});

function plainPng() {
  function chunk(type, data) {
    const bytes = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]);
    bytes.writeUInt32BE(data.length);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  }
  const row = Buffer.alloc(1 + 512 * 4, 255);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from([0, 0, 2, 0, 0, 0, 2, 0, 8, 6, 0, 0, 0])),
    chunk("IDAT", deflateSync(Buffer.concat(Array(512).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("Vite serves the release worker and restores classic WNKT1 attachments", async t => {
  const { chromium } = await import("playwright");
  const { build, createServer } = await import("vite");
  const { wink } = await import("@trywink/vite");
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
  t.after(() => browser.close());
  const root = realpathSync(mkdtempSync(join(tmpdir(), "wink-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>transfer</title>");
  mkdirSync(join(root, "public/__wink/transport"), { recursive: true });
  copyFileSync(new URL("../transport/packing.mjs", import.meta.url), join(root, "public/__wink/transport/packing.mjs"));
  const { output } = await build({
    root,
    configFile: false,
    publicDir: false,
    base: "/app/",
    build: { outDir: join(root, "public/app"), rolldownOptions: { input: fileURLToPath(new URL("../index.mjs", import.meta.url)) } },
  });
  const worker = output.find(asset => asset.fileName.includes("pack-worker-"));
  assert.ok(worker && output.some(asset => asset.fileName.endsWith(".wasm")));
  assert.ok(output.some(chunk => chunk.code?.includes(worker.fileName)));
  // Use the independent release decoder to verify both built workers.
  mkdirSync(join(root, "public/internal"));
  const transfer = new URL(".", import.meta.resolve("@trywink/transfer"));
  for (const file of ["index.mjs", "internal/wink.mjs"]) copyFileSync(new URL(file, transfer), join(root, "public", file));
  writeFileSync(
    join(root, "public", "restore.mjs"),
    `
    import { loadWinkTransfer, TransferPacket } from '/index.mjs';
    self.onmessage = async ({ data }) => {
      const transfer = await loadWinkTransfer('/__wink/transport/generated/wink_transfer.wasm');
      const root = await navigator.storage.getDirectory();
      const f = await root.getFileHandle('test.wnkt', {create: true});
      const w = await f.createWritable();
      await w.write(data);
      await w.close();
      const media = await transfer.restore(TransferPacket.open(f.name));
      const file = await (await root.getFileHandle(media.input)).getFile();
      const bytes = await file.arrayBuffer();
      await root.removeEntry(media.input);
      await root.removeEntry(f.name);
      self.postMessage({kind: media.kind, bytes});
    };
  `,
  );
  const server = await createServer({
    root,
    configFile: false,
    plugins: [wink({ cloud })],
    server: { host: "127.0.0.1", port: 0, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    await server.listen();
    const page = await browser.newPage();
    await page.route("**/__wink/wink.js", route => route.fulfill({ contentType: "text/javascript", body: "" }));
    await page.goto(server.resolvedUrls.local[0]);
    const result = await page.evaluate(
      async ({ png, builtWorker }) => {
        function run(path, data) {
          const worker = new Worker(path, { type: "module" });
          return new Promise((resolve, reject) => {
            worker.onmessage = e => resolve(e.data);
            worker.onerror = e => reject(Error(e.message));
            worker.postMessage(data);
          }).finally(() => worker.terminate());
        }
        const { pack } = await import("/__wink/transport/packing.mjs");
        const root = await navigator.storage.getDirectory();
        const other = await root.getFileHandle("wink-input-unrelated", { create: true });
        const canvas = new OffscreenCanvas(512, 512);
        const ctx = canvas.getContext("2d");
        const pixels = async blob => {
          const bitmap = await createImageBitmap(blob);
          if (bitmap.width !== 512 || bitmap.height !== 512) throw Error("Image size changed");
          ctx.clearRect(0, 0, 512, 512);
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          return ctx.getImageData(0, 0, 512, 512).data;
        };
        const cases = [];
        for (const [kind, blob] of [
          ["audio", new Blob([new Uint8Array(100000)])],
          ["png", new Blob([png], { type: "image/png" })],
          ["raw", new Blob(["<b>Wink</b>".repeat(5000)], { type: "text/html" })],
        ]) {
          const packet = await pack(kind, blob);
          if (!packet || packet.length >= blob.size) throw Error("Expected compact " + kind + " packet");
          const production = await run(builtWorker, { kind, blob });
          if (!production || packet.length !== production.length || !packet.every((x, i) => x === production[i]))
            throw Error("Vite ESM worker and dev middleware produced different packets");
          const restored = await run("/restore.mjs", packet);
          const input = kind === "png" ? await pixels(blob) : new Uint8Array(await blob.arrayBuffer());
          const output = kind === "png" ? await pixels(new Blob([restored.bytes])) : new Uint8Array(restored.bytes);
          cases.push([
            restored.kind,
            String.fromCharCode(...packet.slice(0, 4)),
            packet[4],
            packet[5],
            output.length === input.length && input.every((x, i) => x === output[i]),
          ]);
        }
        const skipped = await pack("audio", new Blob([crypto.getRandomValues(new Uint8Array(64))]));
        const bad = await pack("png", new Blob(["invalid"]));
        const files = await Array.fromAsync(root.keys());
        await root.removeEntry(other.name);
        return { cases, skipped, bad, files };
      },
      { png: new Uint8Array(plainPng()), builtWorker: "/app/" + worker.fileName },
    );
    assert.deepEqual(result.cases[0], ["audio", "WNKT", 1, 3, true]);
    assert.ok([1, 2].includes(result.cases[1][3]));
    assert.deepEqual(result.cases[1], ["png", "WNKT", 1, result.cases[1][3], true]);
    assert.deepEqual(result.cases[2], ["raw", "WNKT", 1, 3, true]);
    assert.equal(result.skipped, undefined);
    assert.equal(result.bad, undefined);
    assert.deepEqual(result.files, ["wink-input-unrelated"]);
  } finally {
    await server.close();
  }
});
