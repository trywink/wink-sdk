// One dedicated browser profile per Unreal Engine project. Its local origin has no listener on the computer.
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { winkCloud } from "../../web/packages/web/dev-server.mjs";

const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");
export const origin = "https://unreal.localhost";
const content = new URL("../Generated/wink/", import.meta.url);
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Unreal Engine · Wink</title>
<link rel="stylesheet" href="/frame.css"></head>
<body><canvas id="unreal-canvas"></canvas><script src="/wink.js" data-project="unreal"></script></body></html>`;
const css = `body { margin: 0; height: 100vh; display: grid; place-items: center; background: #19191d; }
canvas { display: block; max-width: 100vw; max-height: 100vh; user-select: none; }`;
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "worker-src 'self'",
  "font-src 'self'",
  "connect-src 'self' " + winkCloud + " " + winkCloud.replace("https:", "wss:"),
  "img-src data: blob:",
  "media-src blob:",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");
const files = new Map([
  ["/wink.js", "text/javascript"],
  ["/wink-sealed.js", "text/javascript"],
  ["/transport/generated/pack-worker.js", "text/javascript"],
  ["/transport/generated/wink_transfer.wasm", "application/wasm"],
  ...["Inter-Regular", "Inter-Medium", "Inter-SemiBold", "SpaceGrotesk-Bold"].map(name => ["/fonts/" + name + ".woff2", "font/woff2"]),
]);

export async function serve(route) {
  const request = route.request();
  const address = new URL(request.url());
  if (address.origin !== origin || request.method() !== "GET") return route.abort();
  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  const path = address.pathname;
  if (path === "/") {
    headers["Content-Security-Policy"] = policy;
    return route.fulfill({ contentType: "text/html", body: html, headers });
  }
  if (path === "/frame.css") return route.fulfill({ contentType: "text/css", body: css, headers });
  if (!files.has(path)) return route.fulfill({ status: 404, headers });
  if (path.endsWith("pack-worker.js")) {
    headers["Content-Security-Policy"] = "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'self'";
    headers["Cross-Origin-Embedder-Policy"] = "require-corp";
  }
  const body = await readFile(new URL(path.slice(1), content));
  return route.fulfill({ contentType: files.get(path), body, headers });
}

export async function openWindow(root, project, { headless = false, setup } = {}) {
  if (!/^[a-f0-9]{64}$/.test(project)) throw Error("Missing Unreal Engine project");
  const directory = join(root, project);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const context = await chromium.launchPersistentContext(directory, {
    channel: "chrome",
    headless,
    chromiumSandbox: true,
    viewport: null,
    serviceWorkers: "block",
  });
  try {
    await setup?.(context);
    await context.route(origin + "/**", serve);
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(origin + "/");
    await page.locator("#wink-root").waitFor({ state: "attached", timeout: 10000 });
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function showFrame(page, { metadata, width, height, rgba }) {
  if (page.url() !== origin + "/") throw Error("Wink closed");
  const shown = await page.evaluate(
    ({ metadata, width, height, rgba }) => {
      if (location.origin !== "https://unreal.localhost" || !window.Wink) return false;
      const previous = document.getElementById("unreal-canvas");
      if (previous.dataset.frame && window.Wink.busy()) return false;
      const image = previous.cloneNode();
      image.width = width;
      image.height = height;
      const binary = Uint8Array.fromBase64 ? Uint8Array.fromBase64(rgba) : Uint8Array.from(atob(rgba), char => char.charCodeAt(0));
      const pixels = new ImageData(new Uint8ClampedArray(binary.buffer), width, height);
      image.getContext("2d").putImageData(pixels, 0, 0);
      image.dataset.frame = "true";
      previous.replaceWith(image);
      window.Wink.screen(metadata);
      return true;
    },
    { metadata, width, height, rgba },
  );
  await page.bringToFront();
  return shown;
}
