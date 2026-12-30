import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export const scriptPath = "/__wink/wink.js";
const assets = new Set([
  "wink.js",
  "wink-sealed.mjs",
  "transport/generated/pack-worker.mjs",
  "transport/generated/wink_transfer.wasm",
  ...["Inter-Medium", "Inter-Regular", "Inter-SemiBold", "SpaceGrotesk-Bold"].map(name => "fonts/" + name + ".woff2"),
]);

// The worker compresses attachments with WebAssembly. It says what it needs itself, so the page's own policy does not have
// to allow it, and that it may run in a page isolated from other origins.
const workerHeaders = {
  "Content-Security-Policy": "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'self'",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

/** Where a page connects unless its project names a server of its own. */
export const winkCloud = "https://cloud.trywink.dev";

function origin(cloud) {
  const url = typeof cloud === "string" && URL.canParse(cloud) ? new URL(cloud) : null;
  if (url?.protocol !== "https:" || url.origin !== cloud || url.hostname.includes("*"))
    throw new TypeError(
      "Set WINK_CLOUD_URL to the HTTPS origin of your own server, without a trailing slash, or leave it out to use Wink Cloud.",
    );
  return url.origin;
}

// Projects often share an address, such as localhost:5173. By default the project is its folder. The browser gets only
// a digest, so the page never carries a path of this computer.
function projectID(project) {
  if (typeof project !== "string" || !project) throw new TypeError("Set project to a name for this project.");
  return createHash("sha256").update(project).digest("hex").slice(0, 16);
}

// The framework serves the packaged files. Only the public Cloud origin and the project's digest enter the browser.
export function winkAssets({ cloud = process.env.WINK_CLOUD_URL || winkCloud, project = process.cwd() } = {}) {
  const config = JSON.stringify({ cloud: origin(cloud), project: projectID(project) });
  return async (name, method) => {
    if (!assets.has(name) || !["GET", "HEAD"].includes(method)) return;
    const type = name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".woff2") ? "font/woff2" : "text/javascript; charset=utf-8";
    const headers = {
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "Content-Type": type,
      ...(name.endsWith("pack-worker.mjs") && workerHeaders),
    };
    if (method === "HEAD") return { headers };
    const bytes = await readFile(new URL(name, import.meta.url)).catch(error => {
      throw error.code === "ENOENT" ? Error(`Wink has no ${name}. Run npm run build -w @trywink/web in web/.`) : error;
    });
    const body = name === "wink.js" ? bytes.toString() + "\n;window.Wink.start(" + config + ");\n" : bytes;
    return { headers, body };
  };
}

export function winkDev(options) {
  const load = winkAssets(options);
  return async (req, res, next) => {
    const path = req.url?.split("?")[0];
    if (!path?.startsWith("/__wink/")) return next();
    const file = await load(path.slice("/__wink/".length), req.method);
    if (!file) return next();
    for (const [key, value] of Object.entries(file.headers)) res.setHeader(key, value);
    res.end(file.body);
  };
}
