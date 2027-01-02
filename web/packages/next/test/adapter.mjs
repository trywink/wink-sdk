import wink, { winkPages } from "@trywink/next";
const scriptPath = "/api/wink/wink.js";
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const resolve = path => fileURLToPath(new URL(path, import.meta.url));

async function compile(entry, mode) {
  const { outputFiles } = await build({
    entryPoints: [resolve(entry)],
    bundle: true,
    write: false,
    minify: true,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    packages: "external",
    define: { "process.env.NODE_ENV": JSON.stringify(mode) },
  });
  return outputFiles[0].text;
}

for (const path of ["next-app/app/layout.jsx", "next-pages/pages/_app.jsx"]) {
  test(path, async () => {
    const entry = "../../../examples/" + path;
    assert.doesNotMatch(await compile(entry, "production"), /wink/i);
    const source = await compile(entry, "development");
    const scripts = [];
    function jsx(tag, props) {
      if (tag === "Script") scripts.push(props.src);
    }
    const module = {};
    new Function("module", "require", source)(module, name => {
      if (name === "next/script") return "Script";
      assert.equal(name, "react/jsx-runtime");
      return { jsx, jsxs: jsx };
    });
    module.exports.default({});
    assert.deepEqual(scripts, [scriptPath]);
  });
}

for (const path of ["next-app/app/api/wink/[...asset]/route.js", "next-pages/pages/api/wink/[...asset].js"]) {
  test(path + " excludes the adapter from production", async () => {
    const entry = "../../../examples/" + path;
    assert.match(await compile(entry, "development"), /@trywink\/next/);
    const production = await compile(entry, "production");
    assert.doesNotMatch(production, /@trywink\/next/);
    assert.match(production, /404/);
  });
}

test("Next adapters only expose SDK assets in development", async t => {
  const old = { ...process.env };
  t.after(() => {
    process.env = old;
  });
  const req = new Request("https://site.example" + scriptPath);
  process.env.NODE_ENV = "production";
  assert.equal((await wink()(req)).status, 404);
  process.env.NODE_ENV = "development";
  process.env.WINK_CLOUD_URL = "https://cloud.example";
  const read = wink();
  const response = await read(req);
  assert.equal(response.status, 200);
  const script = await response.text();
  const project = text => /;window\.Wink\.start\(\{"cloud":"https:\/\/cloud\.example","project":"([0-9a-f]{16})"\}\);\n$/.exec(text)[1];
  assert.ok(!script.includes(process.cwd()));
  const named = await wink({ project: "shop" })(req);
  assert.notEqual(project(await named.text()), project(script));
  assert.equal((await read(new Request(req, { method: "POST" }))).status, 404);
  assert.equal((await read(new Request("https://site.example/api/wink/config"))).status, 404);
  let body;
  await winkPages()(
    { method: "GET", url: scriptPath },
    {
      setHeader() {},
      end(value) {
        body = value;
      },
    },
  );
  assert.equal(body, script);
});
