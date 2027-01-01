// The overlay in pages with a strict Content-Security-Policy, in Chrome and in the Firefox and WebKit of Playwright where
// they are installed: nothing of Wink may ask for 'unsafe-inline' or 'unsafe-eval', or be refused in silence.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright";
import { winkDev } from "../dev-server.mjs";
import { source } from "./source.mjs";

const cloud = "https://cloud.example",
  wss = "wss://cloud.example";
const NEEDS = `font-src 'self'; connect-src 'self' ${cloud} ${wss}; img-src data: blob:; media-src blob:`;
const POLICIES = {
  "a nonce, strict-dynamic and Trusted Types":
    `default-src 'none'; script-src 'nonce-abc' 'strict-dynamic'; worker-src 'self'; style-src 'nonce-abc'; ${NEEDS}; ` +
    "require-trusted-types-for 'script'; trusted-types wink wink-worker; base-uri 'none'",
  "a nonce alone": `default-src 'none'; script-src 'nonce-abc'; worker-src 'self'; style-src 'nonce-abc'; ${NEEDS}`,
  "its own files alone": `default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'nonce-abc'; ${NEEDS}`,
};

// A page with styles of its own, in a sheet and in an attribute, that its capture has to show.
const APP =
  '<!doctype html><title>App</title><link rel="icon" href="data:,"><style nonce="abc">p{color:rgb(1,2,3)}</style><body><p id="p">Words with style="x"</p>' +
  '<script nonce="abc" src="/app.js"></script>';
const quiet =
  '({ connect() {}, async refresh() { return true; }, reachable: true, async send() { return "accepted"; }, async edit() { return "accepted"; }, async withdraw() { return "accepted"; } })';

// How wink-sealed.mjs carries what compresses an attachment.
const packing = (
  await build({
    entryPoints: [new URL("../transport/packing.mjs", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "esm",
    define: { WINK_CLASSIC: "true" },
  })
).outputFiles[0].text;

const engines = {
  chrome: [chromium, process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }],
  firefox: [firefox, {}],
  webkit: [webkit, {}],
};

async function serve(t, engine, options, csp, header = "Content-Security-Policy") {
  const wink = winkDev({ cloud, project: "strict" });
  const server = createServer((req, res) => {
    res.setHeader(header, csp);
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    if (req.url === "/__wink/packing.mjs") return res.setHeader("Content-Type", "text/javascript; charset=utf-8").end(packing);
    wink(req, res, () => {
      if (req.url === "/app.js")
        return res.setHeader("Content-Type", "text/javascript").end('document.getElementById("p").style.background = "rgb(4,5,6)"');
      if (req.url === "/site.css") return res.setHeader("Content-Type", "text/css").end("i{color:red}");
      if (req.url === "/still.js") {
        // the overlay with a transport that takes everything
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        return res.end(
          `window.__testTransport = () => (${quiet});` +
            source +
            ';Wink.fonts = "/__wink/fonts/"; Wink.channel = () => "demo"; Wink.start({ channels: { demo: {} } });' +
            'window.packIt = async () => (await (await import("/__wink/packing.mjs")).pack("raw", new Blob(["wink ".repeat(20000)]), true))?.length;',
        );
      }
      res.setHeader("Content-Type", "text/html");
      res.end(
        APP +
          (req.url === "/still" ? '<link nonce="abc" rel="stylesheet" href="/site.css">' : "") +
          `<script nonce="abc" src="${req.url === "/still" ? "/still.js" : "/__wink/wink.js"}"></script>`,
      );
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await engine.launch(options);
  t.after(async () => {
    await browser.close();
    server.close();
    server.closeAllConnections();
  });
  const page = await browser.newPage(),
    said = [];
  page.setDefaultTimeout(15_000);
  page.on("console", m => {
    if (/Wink: |Security Policy|Trusted|blocked/i.test(m.text())) said.push(m.text());
  });
  page.on("pageerror", e => said.push(e.message));
  await page.addInitScript(() => {
    window.refused = [];
    document.addEventListener("securitypolicyviolation", e => refused.push(e.effectiveDirective + " " + e.blockedURI + " " + e.sourceFile));
  });
  await page.route(cloud + "/**", route => route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" }, body: "{}" }));
  return { page, said, at: "http://127.0.0.1:" + server.address().port };
}

const opt = (page, name) => page.locator(`#wink-root [data-option="${name}"]`).first();

for (const [name, [engine, options]] of Object.entries(engines)) {
  const skip = name !== "chrome" && !existsSync(engine.executablePath()) && "not installed here";
  for (const [what, csp] of Object.entries(POLICIES))
    test(`${name}: ${what}`, { skip, timeout: 90_000 }, async t => {
      const { page, said, at } = await serve(t, engine, options, csp);
      // The real start: its transport is loaded, its styles and fonts are there.
      await page.goto(at);
      assert.ok(await page.evaluate(() => crossOriginIsolated), "the page is isolated");
      await opt(page, "mark").click();
      await page.locator("#wink-root .connections[open]").waitFor();
      const look = await page.evaluate(async () => {
        const root = document.getElementById("wink-root").shadowRoot,
          dot = root.querySelector(".mark circle");
        await document.fonts.load('16px "Wink Inter"');
        return {
          dock: getComputedStyle(root.querySelector(".dock")).position,
          dot: getComputedStyle(dot).fill,
          left: root.querySelectorAll("[data-css]").length,
          font: [...document.fonts].some(f => f.family.includes("Wink Inter") && f.status === "loaded"),
        };
      });
      assert.equal(look.dock, "fixed");
      assert.match(look.dot, /^rgb\((?!0, 0, 0)/, "a colour set in the markup");
      assert.equal(look.left, 0);
      assert.ok(look.font, "its fonts");
      // A capture and its preview, with the styles of the page.
      await page.goto(at + "/still");
      for (let i = 0; i < 2; i++) assert.ok((await page.evaluate(() => packIt())) < 1000, "the worker compresses");
      await opt(page, "mark").click();
      await opt(page, "capture").click();
      await opt(page, "zone-whole").click();
      await page.locator("#wink-root .compose .hthumb:not(.note)").click();
      const frame = page.frameLocator("#wink-root .viewer iframe");
      await frame.locator("#p").waitFor();
      assert.equal(await page.locator("#wink-root .viewer iframe").getAttribute("sandbox"), "allow-same-origin", "no script may run in it");
      assert.deepEqual(
        await frame.locator("#p").evaluate(p => [getComputedStyle(p).color, getComputedStyle(p).backgroundColor, p.textContent]),
        ["rgb(1, 2, 3)", "rgb(4, 5, 6)", 'Words with style="x"'],
      );
      // The one question about the page's own styles is all that may be refused. (What this test asks inside the frame is a
      // script too, and the browser says so.)
      const refused = await page.evaluate(() => refused);
      assert.ok(refused.every(x => /^style-src-(elem|attr) inline/.test(x)) && refused.length <= 2, refused.join("\n"));
      assert.deepEqual(
        said.filter(x => !/style|allow-scripts/i.test(x)),
        [],
      );
      // It shares the address of the page, but nothing runs in it: not even what this page puts there.
      assert.equal(
        await page.evaluate(() => {
          const frame = document.getElementById("wink-root").shadowRoot.querySelector(".viewer iframe"),
            inside = frame.contentDocument;
          const script = inside.createElement("script"),
            button = inside.createElement("button");
          try {
            script.append("parent.ran = true");
            inside.body.append(script);
          } catch {
            /* Trusted Types */
          }
          try {
            button.setAttribute("onclick", "parent.ran = true");
            inside.body.append(button);
            button.click();
          } catch {
            /* the same */
          }
          return window.ran;
        }),
        undefined,
      );
    });
}

for (const [name, [engine, options]] of Object.entries(engines)) {
  const skip = name !== "chrome" && !existsSync(engine.executablePath()) && "not installed here";
  test(`${name}: what the page stops is said once, with what to add`, { skip, timeout: 90_000 }, async t => {
    const heard = async (csp, path = "", header) => {
      const { page, at } = await serve(t, engine, options, csp, header),
        lines = [];
      page.on("console", m => {
        if (m.text().startsWith("Wink: ")) lines.push(m.text());
      });
      await page.goto(at + path);
      if (path) {
        await page.evaluate(() => window.packIt?.());
        await opt(page, "capture").dispatchEvent("click");
        await opt(page, "zone-whole").dispatchEvent("click");
      } else if (csp.includes("require-trusted-types-for")) {
        // This policy prevents Wink from drawing the mark in the first place.
        await page.waitForFunction(() => window.refused.some(line => line.startsWith("require-trusted-types-for ")));
        assert.equal(await opt(page, "mark").count(), 0);
      } else {
        await opt(page, "mark").click({ timeout: 20_000 });
        await page.locator("#wink-root .probe").click({ timeout: 10_000 });
      }
      await page.evaluate(() => document.fonts.load('16px "Wink Inter"').catch(() => {}));
      await new Promise(resolve => setTimeout(resolve, 1500));
      return lines.sort();
    };
    const says = (what, add, to) => `Wink: this page's Content-Security-Policy stops ${what}. Add ${add} to ${to}.`;
    const bare = "default-src 'none'; script-src 'self'; style-src 'nonce-abc'";
    assert.deepEqual(await heard(bare), [
      says("its connection", cloud + " " + wss, "connect-src"),
      says("its fonts", "'self'", "font-src"),
    ]);
    const still = await heard(bare + "; worker-src 'none'", "/still");
    assert.ok(still.includes(says("the compression of attachments", "'self'", "worker-src")));
    assert.ok(still.includes(says("the styles and images of a capture", "'self'", "connect-src")), still.join("\n"));
    assert.deepEqual(
      await heard(`default-src 'none'; script-src 'nonce-abc'; ${NEEDS}; require-trusted-types-for 'script'; trusted-types app`),
      [says("what it draws", "wink wink-worker", "trusted-types")],
    );
    assert.deepEqual(await heard(bare, "", "Content-Security-Policy-Report-Only"), [], "a policy that only reports stops nothing");
  });
}
