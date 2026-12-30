// A site with nothing but Wink's folder and one <script> tag, served by Python's file server: no adapter, no Node, no
// header that helps. In Chrome, and in the Firefox and WebKit of Playwright where they are installed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import { winkAssets } from "../dev-server.mjs";
import { tagFolder } from "../tag-folder.mjs";

const engines = {
  chrome: [chromium, process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }],
  firefox: [firefox, {}],
  webkit: [webkit, {}],
};

const TAG = '<script src="wink/wink.js"></script>';
const html = tag => `<!doctype html><title>Shop</title><h1>Shop</h1>\n${tag}\n`;
const PAGES = {
  "index.html": html(TAG),
  "head.html": `<!doctype html><html><head><title>Shop</title>${TAG}</head><body><h1>Shop</h1></body></html>`,
  "defer.html": html('<script defer src="wink/wink.js?v=2"></script>'),
  "async.html": html('<script async src="wink/wink.js"></script>'),
  "module.html": html('<script type="module" src="wink/wink.js"></script>'),
  "import.html": html('<script type="module">import "./wink/wink.js"</script>'),
  "added.html": html('<script>document.head.append(Object.assign(document.createElement("script"), { src: "wink/wink.js" }))</script>'),
  "own.html": html('<script type="module" src="wink/wink.js" data-project="shop" data-cloud="https://own.example"></script>'),
  "wrong.html": html('<script src="wink/wink.js" data-cloud="http://own.example/path"></script>'),
  "allowed.html": html('<script src="wink/wink.js" data-allow="https://other.example, https://site.test"></script>'),
  "broad.html": html('<script src="wink/wink.js" data-allow="* https://*.test site.test"></script>'),
  "shop/index.html": html('<script src="../wink/wink.js"></script>'),
  "shop/guide.html": html('<script src="/wink/wink.js"></script>'), // the line of the installation guide
  "incomplete.html": html('<script src="part/wink.js"></script>'),
  "twice.html": html(TAG + TAG),
  "adapter-first.html": html('<script src="adapter/wink.js"></script>' + TAG),
  "adapter-last.html": html(TAG + '<script src="adapter/wink.js"></script>'),
};

let site, server, at;
before(async () => {
  site = await mkdtemp(join(tmpdir(), "wink-tag-"));
  await mkdir(join(site, "shop"));
  await mkdir(join(site, "part"));
  await tagFolder(fileURLToPath(new URL("..", import.meta.url)), join(site, "wink"));
  for (const [name, page] of Object.entries(PAGES)) await writeFile(join(site, name), page);
  await writeFile(join(site, "part/wink.js"), await readFile(join(site, "wink/wink.js")));
  // What an adapter serves, as files.
  const adapter = winkAssets({ project: "shop" });
  await cp(join(site, "wink"), join(site, "adapter"), { recursive: true });
  for (const name of ["wink.js", "wink-sealed.mjs"]) await writeFile(join(site, "adapter", name), (await adapter(name, "GET")).body);
  server = spawn("python3", ["-u", "-m", "http.server", "0", "--bind", "127.0.0.1", "--directory", site], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const port = await new Promise((ok, no) => {
    server.on("error", no);
    server.on("exit", () => no(new Error("python3 -m http.server did not start")));
    let said = "";
    server.stdout.on("data", data => {
      const found = /port (\d+)/.exec((said += data));
      if (found) ok(found[1]);
    });
  });
  at = "http://localhost:" + port;
});
after(async () => {
  server?.kill();
  if (site) await rm(site, { recursive: true, force: true });
});

for (const [name, [engine, options]] of Object.entries(engines)) {
  const skip = name !== "chrome" && !existsSync(engine.executablePath()) && "not installed here";
  const settings = { skip, timeout: 120_000 };
  let browser;
  after(() => browser?.close());
  // `headers`: what https://site.test, the same folder at another address, adds to every answer.
  async function open(t, path, { on = at, headers = {}, body } = {}) {
    browser ??= await engine.launch(options);
    const context = await browser.newContext();
    t.after(() => context.close());
    const page = await context.newPage(),
      asked = [],
      said = [];
    page.setDefaultTimeout(15_000);
    page.on("console", m => {
      if (m.text().startsWith("Wink: ")) said.push(m.text());
    });
    page.on("request", r => asked.push(r.url()));
    await page.route(/^https:\/\/(cloud\.trywink\.dev|own\.example)\//, route =>
      route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" }, body: "{}" }),
    );
    await page.route("https://site.test/**", async route => {
      const { pathname, search } = new URL(route.request().url()),
        got = await fetch(at + pathname + search);
      const type = pathname.endsWith(".wasm") ? "application/octet-stream" : got.headers.get("content-type");
      await route.fulfill({
        status: got.status,
        headers: { "Content-Type": type, ...headers },
        body: body && pathname === "/" + path ? body : Buffer.from(await got.arrayBuffer()),
      });
    });
    await page.goto(on + "/" + path);
    return { page, asked, said, shown: () => page.locator('#wink-root [data-option="mark"]').waitFor() };
  }
  const connects = async page => {
    await page.locator('#wink-root [data-option="mark"]').click();
    await page.locator("#wink-root .connections[open]").waitFor();
  };

  test(`${name}: the tag is enough on localhost, wherever and however it is written`, settings, async t => {
    for (const path of [
      "index.html",
      "head.html",
      "defer.html",
      "async.html",
      "module.html",
      "import.html",
      "added.html",
      "shop/",
      "shop/guide.html",
    ]) {
      const { page, asked, said, shown } = await open(t, path);
      await shown().catch(e => assert.fail(path + ": " + e.message + said));
      await connects(page);
      assert.ok(!asked.some(url => url.startsWith("https://cloud.trywink.dev/")), "opening Connections stays local");
      if (path === "index.html")
        await Promise.all([page.waitForRequest(/^https:\/\/cloud\.trywink\.dev\//), page.locator("#wink-root .probe").click()]);
      assert.ok(
        await page.locator("#wink-root").evaluate(host => host.shadowRoot.innerHTML.includes("Wink · Connections")),
        "its letters, though nobody says the encoding",
      );
      await page.evaluate(() => document.fonts.load('16px "Wink Inter"'));
      assert.ok(
        asked.every(url => url.startsWith(at) || url.startsWith("https://cloud.trywink.dev/") || url.startsWith("data:")),
        path + ": " + asked,
      );
      assert.deepEqual(said, [], path);
    }
  });

  test(`${name}: a project and a server of one's own`, settings, async t => {
    const { page, asked, shown } = await open(t, "own.html");
    await shown();
    await connects(page);
    assert.ok(!asked.some(url => url.startsWith("https://own.example/")));
    await Promise.all([page.waitForRequest(/^https:\/\/own\.example\//), page.locator("#wink-root .probe").click()]);
    assert.ok(!asked.some(url => url.includes("trywink.dev")));
    const wrong = await open(t, "wrong.html");
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 100 && !wrong.said.length; i++) await new Promise(r => setTimeout(r, 50));
    });
    assert.match(wrong.said.join(), /^Wink: it did not start: data-cloud has to be the HTTPS address of your own server/);
  });

  test(`${name}: it starts nowhere else unless the tag names the address`, settings, async t => {
    for (const path of ["index.html", "module.html", "broad.html"]) {
      const { page, asked, said } = await open(t, path, { on: "https://site.test" });
      await page.waitForTimeout(700);
      assert.equal(await page.locator("#wink-root").count(), 0, path);
      assert.deepEqual(
        asked.filter(url => !/\/(\w+\.html|wink\/wink\.js|favicon\.ico)$/.test(url)),
        [],
        "nothing else is asked for",
      );
      assert.deepEqual(said, [
        'Wink: it did not start. It starts on localhost, and this page is at https://site.test. To use it here while you develop, add data-allow="https://site.test" to its script tag.',
      ]);
    }
    const { page, shown, said } = await open(t, "allowed.html", { on: "https://site.test" });
    await shown();
    await connects(page);
    assert.deepEqual(said, []);
    // A server that does not know what a .wasm file is.
    assert.ok(
      await page.evaluate(
        () =>
          new Promise(ok => {
            const worker = new Worker("/wink/transport/generated/pack-worker.js", { type: "module" });
            worker.onmessage = e => ok(e.data?.length > 0 && e.data.length < 1000);
            worker.onerror = () => ok(false);
            worker.postMessage({ blob: new Blob(["wink ".repeat(20000)]), kind: "raw", singlePage: true });
          }),
      ),
      "the worker compresses",
    );
  });

  test(`${name}: a page that changes without being loaded keeps one overlay`, settings, async t => {
    const { page, shown } = await open(t, "index.html");
    await shown();
    const there = () =>
      page.evaluate(() => [...document.querySelectorAll("#wink-root")].map(host => !!host.shadowRoot && document.body.contains(host)));
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => {
        history.pushState(null, "", "/another/address");
        const body = document.body.cloneNode(true); // what some sites keep of a page to show it again
        document.body.replaceWith(body);
        const script = document.createElement("script");
        script.src = "/wink/wink.js";
        body.append(script);
      });
      await page.waitForTimeout(600);
      assert.deepEqual(await there(), [true]);
    }
    await page.evaluate(() => {
      document.body.replaceChildren(document.createElement("main"));
    });
    await page.waitForTimeout(400);
    assert.deepEqual(await there(), [true]);
    await connects(page);
  });

  test(`${name}: one overlay when the tag is written twice or an adapter is in the page too`, settings, async t => {
    for (const path of ["twice.html", "adapter-first.html", "adapter-last.html"]) {
      const { page, said, shown } = await open(t, path);
      await page.waitForTimeout(1200);
      assert.equal(await page.locator("#wink-root").count(), 1, path);
      await shown();
      await connects(page);
      assert.equal(
        await page.evaluate(() =>
          Wink.task("Bigger", {}).then(
            () => "taken",
            e => e.message,
          ),
        ),
        "taken",
        path + ": window.Wink is the one that started",
      );
      assert.deepEqual(said, [], path);
    }
  });

  test(`${name}: with a file missing it says so`, settings, async t => {
    const { page, said } = await open(t, "incomplete.html");
    for (let i = 0; i < 100 && !said.length; i++) await page.waitForTimeout(50);
    assert.equal(said.length, 1);
    assert.match(
      said[0],
      /^Wink: it did not start: it could not load http:\/\/localhost:\d+\/part\/wink-sealed\.js\. Copy the whole folder/,
    );
  });

  test(`${name}: a policy that stops its files is told apart from a file that is missing`, settings, async t => {
    const heard = async (scripts, attribute = "") => {
      const { page, said } = await open(t, "index.html", {
        on: "https://site.test",
        headers: { "Content-Security-Policy": `script-src ${scripts}` },
        body: html(`<script src="wink/wink.js" data-allow="https://site.test" ${attribute}></script>`),
      });
      await page.waitForTimeout(700);
      return (await page.locator("#wink-root").count()) ? ["it started"] : said;
    };
    assert.deepEqual(await heard("https://site.test/wink/wink.js"), [
      "Wink: this page's Content-Security-Policy stops its own files. Add 'self' to script-src.",
    ]);
    const own =
      "sha384-" +
      createHash("sha384")
        .update(await readFile(join(site, "wink/wink.js")))
        .digest("base64");
    // Safari lets a script allowed by its hash load others.
    assert.deepEqual(await heard(`'${own}' 'strict-dynamic'`, `integrity="${own}"`), [
      name === "webkit"
        ? "it started"
        : "Wink: this page's Content-Security-Policy stops its own files. Put the page's nonce on its script tag.",
    ]);
  });

  test(`${name}: with a hash, and with the integrity of every file`, settings, async t => {
    const hash = async file =>
      "sha384-" +
      createHash("sha384")
        .update(await readFile(join(site, "wink", file)))
        .digest("base64");
    const [own, sealed] = [await hash("wink.js"), await hash("wink-sealed.js")];
    const map = JSON.stringify({ integrity: { "/wink/wink-sealed.js": sealed } });
    const body = html(
      `<script type="importmap">${map}</script><script src="wink/wink.js" integrity="${own}" crossorigin data-allow="https://site.test"></script>`,
    );
    const { page, shown, said } = await open(t, "index.html", {
      on: "https://site.test",
      body,
      headers: {
        "Content-Security-Policy":
          `default-src 'none'; script-src '${own}' '${sealed}' 'sha256-${createHash("sha256").update(map).digest("base64")}'; worker-src 'self'; ` +
          "font-src 'self'; connect-src 'self' https://cloud.trywink.dev wss://cloud.trywink.dev; img-src data: blob:; media-src blob:; require-trusted-types-for 'script'",
        "Integrity-Policy": "blocked-destinations=(script)",
      },
    });
    await shown();
    await connects(page);
    assert.deepEqual(said, []);
  });
}
