// A page at a local address goes with its styles, images and fonts in its copy, since the computer that draws it may not
// reach that address (docs/PROTOCOL.md#attachments). `node packages/web/test/local-page.mjs` in web/, with Chrome installed.
// The real overlay on a page of its own; every address is answered here, with no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { source } from "./source.mjs";

const font = fs.readFileSync(new URL("../fonts/SpaceGrotesk-Bold.woff2", import.meta.url));
const square = colour =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="${colour}"/></svg>`;
const HOME = "http://localhost:4321",
  CDN = "https://cdn.example";
const answers = {
  [HOME + "/"]: [
    "text/html",
    `<!doctype html><html><head><title>Shop</title>
    <link rel="stylesheet" href="/css/site.css"><link rel="stylesheet" href="${CDN}/public.css"><link rel="stylesheet" href="/css/print.css" media="print">
    <link rel="stylesheet" title="Day" href="/css/day.css"><link rel="alternate stylesheet" title="Night" href="/css/night.css"><link id="off" rel="stylesheet" href="/css/off.css">
    <style>.inline{background:url(/img/inline.svg);width:60px;height:40px}</style></head>
    <body><h1>Shop</h1><div class="card">Two shirts</div><img id="sharp" src="/img/no.svg" srcset="/img/no.svg, /img/sharp.svg 2x"><div class="bg"></div><div class="inline"></div><div class="attr" style="background:url('img/attr.svg');width:60px;height:40px"></div>
    <img id="plain" src="img/plain.svg"><picture><source srcset="/img/chosen.svg"><img id="chosen" src="/img/no.svg"></picture>
    <img id="missing" src="/img/missing.svg" width="30" height="30"><img id="public" src="${CDN}/public.svg"><p>After</p><i>wink-asset-0001</i>
    <script>document.getElementById("off").sheet.disabled = true</script></body></html>`,
  ],
  [HOME + "/css/site.css"]: [
    "text/css",
    `@import "more/more.css" screen;@font-face{font-family:Shop;src:url(../font.woff2) format("woff2")}
    h1{font-family:Shop;color:rgb(1,2,3);content:"</style>"}body{margin:8px}/* the source */
    :root{--line:#c33;--gap:6px}.card{border:2px solid var(--line);border-bottom:0;padding:var(--gap);padding-left:20px}`,
  ],
  [HOME + "/css/more/more.css"]: [
    "text/css",
    `@import "last.css";@import url("${CDN}/more.css");.bg{background:url(../../img/bg.svg);width:60px;height:40px}`,
  ],
  [HOME + "/css/more/last.css"]: ["text/css", `.card{background:url("../../img/card.svg#a")}`],
  [HOME + "/css/day.css"]: ["text/css", "body{background:#fafafa}"],
  [HOME + "/css/night.css"]: ["text/css", "body{background:#111}"],
  [HOME + "/css/off.css"]: ["text/css", "h1{letter-spacing:9px}"],
  [HOME + "/css/print.css"]: ["text/css", "h1{display:none}"],
  [HOME + "/font.woff2"]: ["application/octet-stream", font],
  ...Object.fromEntries(
    ["bg", "inline", "attr", "plain", "chosen", "no", "card"].map((name, i) => [
      `${HOME}/img/${name}.svg`,
      ["image/svg+xml; charset=utf-8", square(`hsl(${i * 50} 90% 50%)`)],
    ]),
  ),
  [HOME + "/img/sharp.svg"]: ["image/svg+xml", square("teal").replace('width="60" height="40"', 'width="120" height="80"')],
  [CDN + "/more.css"]: ["text/css", "p{letter-spacing:3px}"],
  [CDN + "/public.css"]: ["text/css", "p{color:rgb(4,5,6)}"],
  [CDN + "/public.svg"]: ["image/svg+xml", square("#123")],
};

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

// `asked`: what a page asks for. `only`: what is answered; anything else is refused, as from a computer on another network.
async function visit(url, { only = () => true, pages = answers } = {}) {
  const page = await browser.newPage({ viewport: { width: 420, height: 600 }, deviceScaleFactor: 2 }),
    asked = [];
  page.setDefaultTimeout(20_000);
  await page.route("**/*", route => {
    const address = route.request().url();
    asked.push(address);
    const [contentType, body] = (only(address) && pages[address]) || [];
    return body ? route.fulfill({ contentType, body }) : route.abort();
  });
  await page.goto(url, { waitUntil: "load" });
  return { page, asked };
}

async function overlay(page, { screen = true } = {}) {
  await page.evaluate(screen => {
    window.__testTransport = () => ({
      connect() {},
      async refresh() {
        return true;
      },
      async send(_manifest, files) {
        window.sent = await Promise.all(files.map(async ([name, blob]) => [name, await blob.text()]));
        return "accepted";
      },
    });
    if (!screen)
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          getUserMedia: async () => {
            throw new DOMException("", "NotAllowedError");
          },
        },
      });
  }, screen);
  await page.evaluate(code => {
    const script = Object.assign(document.createElement("script"), { nonce: "n", textContent: code });
    document.head.append(script);
  }, source);
  await page.evaluate(async () => {
    Wink.fonts = false;
    Wink.channel = () => "demo";
    await Wink.start({ channels: { demo: {} } });
  });
  const press = id => page.locator(`[data-option="${id}"]`).dispatchEvent("click");
  const sent = async () => {
    await page.locator(".compose textarea").fill("Look");
    await press("send");
    await page.waitForFunction(() => window.sent);
    return new Map(await page.evaluate(() => sent));
  };
  return { press, sent };
}

// The copy as a computer on another network draws it.
async function drawn(html) {
  const away = "https://drawn.example/",
    { page, asked } = await visit(away, { only: url => !url.startsWith(HOME), pages: { ...answers, [away]: ["text/html", html] } });
  await page.evaluate(() => document.fonts.ready);
  return { page, asked: asked.slice(1) };
}

// A page once it has finished painting: two pictures alike, one after the other.
async function picture(page) {
  let last = await page.screenshot();
  for (let tries = 0; tries < 20; tries++) {
    await page.waitForTimeout(50);
    const next = await page.screenshot();
    if (next.equals(last)) break;
    last = next;
  }
  return last;
}

test("a capture of a local page is drawn the same with nothing asked of this network", async () => {
  const { page } = await visit(HOME + "/");
  await page.evaluate(() => document.fonts.ready);
  const seen = await picture(page),
    { press, sent } = await overlay(page);
  await press("capture");
  await press("zone-whole");
  const html = (await sent()).get("page.html"),
    copy = await drawn(html);
  assert.deepEqual(
    copy.asked.filter(url => url.startsWith(HOME)),
    [HOME + "/img/missing.svg"],
    "only what nobody has",
  );
  assert.deepEqual(
    copy.asked.filter(url => url.startsWith(CDN)).sort(),
    [CDN + "/more.css", CDN + "/public.css", CDN + "/public.svg"],
    "what is public is still asked for",
  );
  assert.equal(await copy.page.evaluate(() => getComputedStyle(document.querySelector("h1")).color), "rgb(1, 2, 3)");
  assert.ok(await copy.page.evaluate(() => document.fonts.check("20px Shop")), "with its font");
  assert.ok(seen.equals(await picture(copy.page)), "pixel by pixel");
  assert.ok(!html.includes("the source"), "with no notes of the styles");
  await copy.page.close();
  await page.close();
});

test("a page with its policy in a <meta> is drawn the same: the policy stays out of the copy", async () => {
  const policy =
    "default-src 'none'; script-src 'nonce-n'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'";
  const pages = {
    ...answers,
    [HOME + "/"]: page(
      `<meta http-equiv="Content-Security-Policy" content="${policy}"><link rel="stylesheet" href="/css/site.css">`,
      `<h1>Shop</h1><div class="card">Two shirts</div><img src="img/plain.svg"><div class="bg"></div>`,
    ),
  };
  const { page: shop } = await visit(HOME + "/", { pages });
  await shop.evaluate(() => document.fonts.ready);
  const seen = await picture(shop),
    { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  const html = (await sent()).get("page.html"),
    copy = await drawn(html);
  assert.ok(!/content-security-policy/i.test(html));
  assert.deepEqual(
    copy.asked.filter(url => url.startsWith(HOME)),
    [],
  );
  assert.ok(seen.equals(await picture(copy.page)), "pixel by pixel");
  await copy.page.close();
  await shop.close();
});

test("what does not fit leaves its place", async () => {
  const noise = Buffer.alloc(3_200_000, "<!-- a large drawing -->");
  const large = square("red").replace("</svg>", noise + "</svg>");
  const { page } = await visit(HOME + "/", { pages: { ...answers, [HOME + "/img/plain.svg"]: ["image/svg+xml", large] } });
  const box = p => p.evaluate(() => ["plain", "chosen"].map(id => JSON.stringify(document.getElementById(id).getBoundingClientRect())));
  await page.evaluate(() => document.fonts.ready);
  const seen = await box(page),
    { press, sent } = await overlay(page);
  await press("capture");
  await press("zone-whole");
  const html = (await sent()).get("page.html"),
    copy = await drawn(html);
  assert.ok(html.length < 1_000_000);
  assert.deepEqual(await box(copy.page), seen);
  await copy.page.close();
  await page.close();
});

test("a recording carries each image once, however many frames show it", async () => {
  const { page } = await visit(HOME + "/"),
    { press, sent } = await overlay(page, { screen: false });
  await press("record");
  await press("zone-whole");
  for (const word of ["one", "two", "three"]) {
    await page.waitForTimeout(500);
    await page.evaluate(word => {
      document.querySelector("p").textContent = word;
    }, word);
  }
  await page.waitForTimeout(500);
  await page.locator(".pill").dispatchEvent("click");
  await page.locator(".compose textarea").waitFor();
  await page.getByRole("button", { name: /^View · / }).dispatchEvent("click");
  await page.waitForFunction(() =>
    [...document.getElementById("wink-root").shadowRoot.querySelectorAll("iframe")].some(
      f => f.srcdoc.includes("data:image/svg+xml;base64") && !/wink-asset-[\da-f]{16}/.test(f.srcdoc),
    ),
  );
  await page.keyboard.press("Escape");
  const files = await sent(),
    { assets } = JSON.parse(files.get("timeline.json"));
  const frames = [...files].filter(([name]) => /^frame-\d{4}\.html$/.test(name)).map(([, html]) => html);
  assert.ok(frames.length >= 3);
  assert.equal(new Set(Object.values(assets)).size, 8, "seven images and the font");
  assert.ok(Object.keys(assets).every(name => /^wink-asset-[\da-f]{16}-\d{4}$/.test(name)));
  for (const html of frames) {
    assert.ok(!html.includes("data:image/svg+xml;base64"), "none of them in a frame");
    const copy = await drawn(html.replace(/wink-asset-[\da-f]{16}-\d{4}/g, name => assets[name]));
    assert.deepEqual(
      copy.asked.filter(url => url.startsWith(HOME)),
      [HOME + "/img/missing.svg"],
    );
    assert.equal(await copy.page.locator("i").textContent(), "wink-asset-0001", "what the page says is not one of the names");
    await copy.page.close();
  }
  await page.close();
});

test("a public page goes as it is, with its links", async () => {
  const site = "https://shop.example/",
    { page } = await visit(site, {
      pages: {
        ...answers,
        [site]: ["text/html", `<!doctype html><link rel="stylesheet" href="${CDN}/public.css"><img src="${CDN}/public.svg"><p>Hello</p>`],
      },
    });
  const { press, sent } = await overlay(page);
  await press("capture");
  await press("zone-whole");
  const html = (await sent()).get("page.html");
  assert.ok(html.includes(`href="${CDN}/public.css"`) && html.includes(`src="${CDN}/public.svg"`) && !html.includes("data:"));
  await page.close();
});

const page = (head, body) => ["text/html", `<!doctype html><html><head><title>Shop</title>${head}</head><body>${body}</body></html>`];
const drawings = html =>
  [...html.matchAll(/data:image\/svg\+xml;base64,([\w+/=]+)/g)].map(m => Buffer.from(m[1], "base64").toString()).join();

test("a photo goes with the pixels that are seen, and keeps its size", async () => {
  const maker = await browser.newPage();
  const photo = Buffer.from(
    (
      await maker.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 2000;
        canvas.height = 1500;
        const pen = canvas.getContext("2d"),
          dots = pen.createImageData(2000, 1500);
        for (let i = 0; i < dots.data.length; i++) dots.data[i] = i % 4 === 3 ? 255 : Math.random() * 255;
        pen.putImageData(dots, 0, 0);
        return canvas.toDataURL("image/jpeg", 0.9);
      })
    ).split(",")[1],
    "base64",
  );
  await maker.close();
  const pages = {
    [HOME + "/"]: page(
      "<style>img{max-width:100px}</style>",
      `<img src="/photo.jpg"><div style="height:3000px"></div><img src="/far.jpg"><p>After</p>`,
    ),
    [HOME + "/photo.jpg"]: ["image/jpeg", photo],
    [HOME + "/far.jpg"]: ["image/jpeg", photo],
  };
  const { page: shop } = await visit(HOME + "/", { pages }),
    box = p => p.evaluate(() => [...document.querySelectorAll("img, p")].map(el => JSON.stringify(el.getBoundingClientRect())));
  const seen = await box(shop),
    { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  await shop.getByRole("button", { name: /^View · / }).dispatchEvent("click");
  await shop.waitForFunction(() =>
    [...document.getElementById("wink-root").shadowRoot.querySelectorAll("iframe")].some(f =>
      /srcset="data:image\/webp;base64,[\w+/=]+ 0\.1x"/.test(f.srcdoc),
    ),
  );
  await shop.keyboard.press("Escape");
  const html = (await sent()).get("page.html"),
    copy = await drawn(html);
  assert.match(
    html,
    /<img srcset="data:image\/webp;base64,[\w+/=]+ 0\.1x">/,
    "200 of its 2,000 pixels across, for 100 points of a sharp screen",
  );
  assert.equal(html.match(/data:image\/webp/g).length, 1, "the one far below the screen stays out");
  assert.deepEqual(await box(copy.page), seen);
  await copy.page.close();
  await shop.close();
});

test("what is on screen goes first, and an image counts each time it is there", async () => {
  const drawing = (name, size) => ["image/svg+xml", square("red").replace("</svg>", `<!--${name} ${"x".repeat(size)}--></svg>`)];
  const others = Array.from({ length: 10 }, (_, i) => "other-" + i);
  const pages = {
    [HOME + "/"]: page(
      "",
      `<img src="/what-hero.svg"><div style="height:3000px"></div>${others.map(name => `<img src="/${name}.svg">`).join("")}${`<img src="/what-icon.svg">`.repeat(30)}`,
    ),
    [HOME + "/what-hero.svg"]: drawing("what-hero", 1_500_000),
    [HOME + "/what-icon.svg"]: drawing("what-icon", 90_000),
    ...Object.fromEntries(others.map(name => [`${HOME}/${name}.svg`, drawing(name, 100_000)])),
  };
  const { page: shop } = await visit(HOME + "/", { pages }),
    { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  const html = (await sent()).get("page.html"),
    inside = drawings(html);
  assert.ok(inside.includes("what-hero") && inside.includes("other-") && !inside.includes("what-icon"));
  assert.ok(html.length < 3_100_000);
  await shop.close();
});

test("an area takes no image from outside it", async () => {
  const secret = name => ["image/svg+xml", square("red").replace("</svg>", `<!--${name}--></svg>`)];
  const pages = {
    [HOME + "/"]: page(
      `<link rel="stylesheet" href="/s.css"><style>.own{background:url(/own.svg);height:50px}</style>`,
      `<div class="in" style="height:200px">In it</div><div class="face"></div><div class="own"></div><img src="/img.svg">`,
    ),
    [HOME + "/s.css"]: ["text/css", ".in{background:url(/in.svg)}.face::before{content:url(/face.svg)}"],
    ...Object.fromEntries(["in", "face", "own", "img"].map(name => [`${HOME}/${name}.svg`, secret("what-" + name)])),
  };
  const { page: shop } = await visit(HOME + "/", { pages }),
    { press, sent } = await overlay(shop);
  await press("capture");
  await shop.mouse.move(20, 20);
  await shop.mouse.down();
  await shop.mouse.move(200, 120, { steps: 4 });
  await shop.mouse.up();
  assert.deepEqual(drawings((await sent()).get("page.html")).match(/what-\w+/g), ["what-in"]);
  await shop.close();
});

test("the page's server is asked only for what the page uses", async () => {
  const pages = {
    [HOME + "/"]: page(`<link rel="stylesheet" href="/f.css">`, "<h1>Shop</h1>"),
    [HOME + "/used.woff2"]: ["font/woff2", font],
    [HOME + "/f.css"]: [
      "text/css",
      `h1{font-family:Used}.never{background:url(/never.svg)}@font-face{font-family:Used;src:url(/used.woff2) format("woff2"),url(/used.ttf) format("truetype")}@font-face{font-family:Other;src:url(/other.woff2)}`,
    ],
  };
  const { page: shop, asked } = await visit(HOME + "/", { pages });
  await shop.evaluate(() => document.fonts.ready);
  const { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  assert.equal((await sent()).get("page.html").match(/data:font\/woff2/g).length, 1);
  assert.deepEqual(
    asked.filter(url => /ttf|other|never/.test(url)),
    [],
  );
  await shop.close();
});

test("a capture makes none of the page's own elements again", async () => {
  const { page: shop } = await visit(HOME + "/", {
    pages: {
      [HOME + "/"]: page(
        "",
        `<my-cart>Two shirts</my-cart><script>window.made = 0; customElements.define("my-cart", class extends HTMLElement { constructor() { super(); made++; } })</script>`,
      ),
    },
  });
  const { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  assert.match((await sent()).get("page.html"), /<my-cart>Two shirts/);
  assert.equal(await shop.evaluate(() => made), 1);
  await shop.close();
});

test("styles that a script changed go as the browser has them", async () => {
  const { page: shop } = await visit(HOME + "/", {
    pages: {
      [HOME + "/"]: page(`<link rel="stylesheet" href="/s.css">`, "<h1>Shop</h1>"),
      [HOME + "/s.css"]: ["text/css", "h1{color:red}"],
    },
  });
  await shop.evaluate(() => document.styleSheets[0].insertRule("h1{color:rgb(1,2,3)}", 1));
  const { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  const copy = await drawn((await sent()).get("page.html"));
  assert.equal(await copy.page.evaluate(() => getComputedStyle(document.querySelector("h1")).color), "rgb(1, 2, 3)");
  await copy.page.close();
  await shop.close();
});

async function record(shop, during) {
  const { press, sent } = await overlay(shop, { screen: false });
  await press("record");
  await press("zone-whole");
  await during();
  await shop.waitForTimeout(500);
  await shop.locator(".pill").dispatchEvent("click");
  await shop.locator(".compose textarea").waitFor({ timeout: 5000 });
  return sent();
}

const changes = shop =>
  shop.evaluate(() => {
    document.querySelector("h1").textContent = "Sale";
  });

test("a file inside a stylesheet, however long, is stepped over", async () => {
  const file = `"data:font/woff2;base64,${"A".repeat(12_000_000)}"`,
    pages = {
      [HOME + "/"]: page(`<link rel="stylesheet" href="/s.css">`, "<h1>Shop</h1>"),
      [HOME + "/s.css"]: ["text/css", `@font-face{font-family:Own;src:url(${file})}h1{color:rgb(1,2,3)}`],
    };
  const { page: shop } = await visit(HOME + "/", { pages }),
    { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  const html = (await sent()).get("page.html");
  assert.ok(html.includes(file) && html.includes("rgb(1,2,3)"));
  await shop.close();
});

test("what goes wrong while the files are read stops neither «Send» nor the end of a recording", async () => {
  const pages = {
    [HOME + "/"]: page("", `<h1>Shop</h1><img src="/img/plain.svg">`),
    [HOME + "/img/plain.svg"]: answers[HOME + "/img/plain.svg"],
  };
  const { page: shop } = await visit(HOME + "/", { pages }),
    broken = () =>
      shop.evaluate(() => {
        window.FileReader = class {
          readAsDataURL() {
            throw Error("the page's own");
          }
        };
        performance.getEntriesByType = () => {
          throw Error("the page's own");
        };
      });
  await broken();
  const { press, sent } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  assert.match((await sent()).get("page.html"), /<h1>Shop/);
  await shop.reload();
  await broken();
  const files = await record(shop, async () => {
    await shop.waitForTimeout(500);
    await changes(shop);
  });
  assert.match(files.get("frame-0002.html"), /<h1>Sale/);
  await shop.close();
});

test("a recording shows no image of another moment", async () => {
  const { page: shop } = await visit(HOME + "/", { pages: { [HOME + "/"]: page("", `<h1>Shop</h1><img width="60" height="40">`) } });
  // As a preview does: the browser keeps what is drawn, and the page lets its address go.
  const show = colour =>
    shop.evaluate(async drawing => {
      const image = document.querySelector("img"),
        url = URL.createObjectURL(new Blob([drawing], { type: "image/svg+xml" }));
      await new Promise(ok => {
        image.onload = ok;
        image.src = url;
      });
      URL.revokeObjectURL(url);
      document.querySelector("h1").textContent = drawing.match(/fill="(\w+)"/)[1];
    }, square(colour));
  await show("red");
  const files = await record(shop, async () => {
      await shop.waitForTimeout(500);
      await show("blue");
    }),
    { assets } = JSON.parse(files.get("timeline.json"));
  const first = files.get("frame-0001.html"),
    last = files.get("frame-0002.html"),
    name = /wink-asset-[\da-f]{16}-\d{4}/;
  assert.ok(first.includes("<h1>red") && last.includes("<h1>blue"));
  assert.ok(
    assets[last.match(name)[0]] && !name.test(first),
    "the last one is still there to be drawn; the first is not, and leaves its place",
  );
  assert.match(first, /<img[^>]* src="data:image\/svg\+xml,/);
  await shop.close();
});

// A server of its own: an answer that is slow, or that never ends.
async function shopWith(t, answer) {
  const server = http.createServer((request, response) => {
    if (request.url === "/image") return answer(response);
    response.writeHead(200, { "content-type": "text/html" }).end(page("", `<h1>Shop</h1><img src="/image" width="50" height="50">`)[1]);
  });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  const shop = await browser.newPage();
  t.after(async () => {
    await shop.close();
    server.closeAllConnections();
    server.close();
  });
  await shop.goto(`http://localhost:${server.address().port}/`, { waitUntil: "domcontentloaded" });
  return shop;
}

test("the card opens at once, and «Send» waits for what is still being read", async t => {
  const shop = await shopWith(t, response =>
    setTimeout(() => response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" }).end(square("red")), 1000),
  );
  await shop.waitForLoadState("load");
  const { press, sent } = await overlay(shop);
  await press("chat");
  await shop.locator(".compose textarea").fill("The button is wrong");
  await press("capture");
  await press("zone-whole");
  assert.ok(
    await shop.evaluate(() =>
      document.getElementById("wink-root").shadowRoot.querySelector(".compose").innerText.includes("Capture ready"),
    ),
  );
  assert.ok(drawings((await sent()).get("page.html")).includes("red"));
});

test("«Send» keeps the words while it waits: the page can go away", async t => {
  let asked = 0;
  const shop = await shopWith(t, response =>
    asked++ ? null : response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" }).end(square("red")),
  );
  await shop.waitForLoadState("load");
  const { press } = await overlay(shop);
  await press("capture");
  await press("zone-whole");
  await shop.locator(".compose textarea").fill("The button is wrong");
  await press("send");
  await shop.reload({ waitUntil: "domcontentloaded" });
  await overlay(shop);
  await shop.locator(".compose textarea").waitFor();
  assert.equal(await shop.locator(".compose textarea").inputValue(), "The button is wrong");
});

test("an image that never ends goes as it is on screen, and leaves nothing open", async t => {
  const maker = await browser.newPage();
  const shot = Buffer.from(
    (
      await maker.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.getContext("2d").fillRect(0, 0, 50, 50);
        return canvas.toDataURL("image/jpeg");
      })
    ).split(",")[1],
    "base64",
  );
  await maker.close();
  const open = new Set();
  const shop = await shopWith(t, response => {
    response.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=f" });
    open.add(response);
    const timer = setInterval(
      () =>
        response.write(
          Buffer.concat([
            Buffer.from(`--f\r\nContent-Type: image/jpeg\r\nContent-Length: ${shot.length}\r\n\r\n`),
            shot,
            Buffer.from("\r\n"),
          ]),
        ),
      50,
    );
    response.on("close", () => {
      clearInterval(timer);
      open.delete(response);
    });
  });
  await shop.waitForFunction(() => document.querySelector("img").naturalWidth);
  const { press, sent } = await overlay(shop);
  for (let i = 0; i < 3; i++) {
    await press("capture");
    await press("zone-whole");
    assert.match((await sent()).get("page.html"), /<img src(set)?="data:image\/webp;base64,/);
    await shop.evaluate(() => {
      window.sent = null;
    });
  }
  await shop.waitForTimeout(300);
  assert.equal(open.size, 1, "the page's own");
});

for (const tool of ["capture", "record"]) {
  test("a returning drag on Whole screen does not start " + tool, async () => {
    const { page } = await visit(HOME + "/");
    const { press } = await overlay(page, { screen: false });
    await press(tool);
    const whole = page.locator('[data-option="zone-whole"]');
    await whole.waitFor();
    const box = await whole.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 20, y);
    await page.mouse.move(x, y);
    await page.mouse.up();
    assert(await whole.isVisible());
    await page.mouse.down();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.mouse.up();
    assert(await whole.isVisible());
    await page.mouse.down();
    await whole.dispatchEvent("pointerdown", { isPrimary: false, pointerId: 9, pointerType: "touch", buttons: 1 });
    await page.mouse.up();
    assert(await whole.isVisible());
    await whole.click();
    await whole.waitFor({ state: "hidden", timeout: 5000 });
    await page.close();
  });
}
