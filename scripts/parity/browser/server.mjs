// One process per dev server. Next keeps the project root and the active router in process-wide state.
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { tagFolder } from "../../../web/packages/web/tag-folder.mjs";

const hostname = "127.0.0.1";
const server = createServer();
process.on("disconnect", () => process.exit());
server.listen(0, hostname);
await once(server, "listening");
const { port } = server.address();

async function plainHTML() {
  await tagFolder(fileURLToPath(new URL("../../../web/packages/web/", import.meta.url)), "wink");
  const files = new Set((await readdir("wink", { recursive: true })).map(path => "/wink/" + path));
  const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".woff2": "font/woff2" };
  return async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = pathname === "/" ? "index.html" : files.has(pathname) && pathname.slice(1);
    if (!file || !types[extname(file)]) return response.writeHead(404).end();
    response.writeHead(200, { "Content-Type": types[extname(file)] }).end(await readFile(file));
  };
}

async function handler() {
  if (process.argv[2] === "html") return plainHTML();
  if (process.argv[2] === "vite") {
    const { createServer } = createRequire(new URL("../../../web/package.json", import.meta.url))("vite");
    const vite = await createServer({
      server: { middlewareMode: true, ws: { server, clientPort: port }, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    return vite.middlewares;
  }
  const { default: next } = await import("next");
  // The adapters live outside the temporary examples. Webpack can resolve their workspace links.
  const app = next({ dev: true, webpack: true, hostname, port });
  await app.prepare();
  return app.getRequestHandler();
}

server.on("request", await handler());
process.send(`http://${hostname}:${port}`);
