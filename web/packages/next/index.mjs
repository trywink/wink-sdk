import { winkAssets } from "../web/dev-server.mjs";

function assets(options) {
  if (process.env.NODE_ENV !== "development") return async () => undefined;
  const load = winkAssets(options);
  return (url, method) => {
    const path = new URL(url, "https://wink.invalid").pathname;
    const prefix = "/api/wink/";
    if (path.startsWith(prefix)) return load(path.slice(prefix.length), method);
  };
}

export function wink(options) {
  const read = assets(options);
  return async request => {
    const file = await read(request.url, request.method);
    return file ? new Response(file.body, { headers: file.headers }) : new Response(null, { status: 404 });
  };
}

export function winkPages(options) {
  const read = assets(options);
  return async (req, res) => {
    const file = await read(req.url, req.method);
    if (!file) return res.status(404).end();
    for (const [key, value] of Object.entries(file.headers)) res.setHeader(key, value);
    res.end(file.body);
  };
}

export default wink;
