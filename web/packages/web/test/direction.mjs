// Wink in a page that reads from right to left: the same Wink, drawn piece by piece where it is in any other page, and
// what a person writes read by its own letters.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { source } from "./source.mjs";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

const ARABIC = "غيّر لون الزر، من فضلك!",
  ENGLISH = "Make this button blue!";

async function open(t, viewport, dir) {
  const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
  t.after(() => page.close());
  page.setDefaultTimeout(20_000);
  await page.route("https://wink.test/", route =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html dir="${dir}" lang="ar"><title>App</title>${dir === "rtl" ? "<style>*{direction:rtl}</style>" : ""}<body style="margin:0;background:#fff;direction:${dir}">`,
    }),
  );
  await page.goto("https://wink.test/");
  await page.evaluate(() => {
    window.__testTransport = () => ({
      connect(receive) {
        window.receive = receive;
      },
      async refresh() {
        return true;
      },
      reachable: true,
      async send() {
        return "accepted";
      },
      async edit() {
        return "accepted";
      },
    });
  });
  await page.addScriptTag({ content: source });
  await page.evaluate(async () => {
    Wink.fonts = false;
    Wink.channel = () => "demo";
    await Wink.start({ channels: { demo: {} } });
  });
  for (const text of [ARABIC, ENGLISH]) await page.evaluate(t => Wink.task(t), text);
  return page;
}
/** Every piece on the screen, its place to a tenth of a pixel, and any that does not read from left to right. */
const pieces = page =>
  page.evaluate(() => {
    const root = [...document.querySelectorAll("*")].find(e => e.shadowRoot).shadowRoot,
      drawn = [],
      turned = [];
    for (const e of root.querySelectorAll("*")) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || e.localName === "style") continue;
      const name = `${e.localName}.${e.getAttribute("class") ?? ""}`;
      drawn.push([name, ...[r.x, r.y, r.width, r.height].map(n => Math.round(n * 10) / 10)].join(" "));
      if (getComputedStyle(e).direction !== "ltr") turned.push(name);
    }
    return { drawn, turned };
  });
/** Whether the first letter of the words is drawn to the right of the last one. */
const read = (page, selector, words) =>
  page
    .locator(selector)
    .filter({ hasText: words })
    .first()
    .evaluate((e, words) => {
      const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      let node = walk.nextNode();
      while (node && !node.data.includes(words)) node = walk.nextNode();
      const at = i => {
        const r = document.createRange();
        r.setStart(node, i);
        r.setEnd(node, i + 1);
        return r.getBoundingClientRect();
      };
      const from = node.data.indexOf(words),
        first = at(from),
        last = at(from + words.length - 1);
      return first.x > last.x ? "from the right" : "from the left";
    }, words);

const opt = (page, name) => page.locator(`[data-option="${name}"]`).first();
const steps = {
  bar: page => opt(page, "mark").click(),
  "new task": page => opt(page, "chat").click(),
  inbox: async page => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    if (!(await page.locator(".dock.open").count())) await opt(page, "mark").click();
    await opt(page, "queue").click();
    await page.locator(".row").first().waitFor();
  },
  conversation: page => page.locator(".row b", { hasText: ARABIC }).click(),
};

for (const [name, viewport] of [
  ["a computer", { width: 1100, height: 760 }],
  ["a phone", { width: 390, height: 760 }],
]) {
  test(`on ${name}, every piece is where it is in a page that reads from left to right`, async t => {
    const pages = [await open(t, viewport, "ltr"), await open(t, viewport, "rtl")];
    for (const [step, go] of Object.entries(steps)) {
      const seen = [];
      for (const page of pages) {
        await go(page);
        await page.waitForTimeout(500);
        seen.push(await pieces(page));
      }
      assert.ok(seen[0].drawn.length > 5, step);
      assert.deepEqual(seen[1].drawn, seen[0].drawn, step);
      assert.deepEqual(seen[1].turned, [], step);
    }
  });
}

test("what a person writes is read by its own letters, and Wink's words by theirs", async t => {
  for (const dir of ["ltr", "rtl"]) {
    const page = await open(t, { width: 390, height: 760 }, dir);
    await steps.bar(page);
    await steps.inbox(page);
    assert.equal(await read(page, ".row b", ARABIC), "from the right", dir);
    assert.equal(await read(page, ".row b", ENGLISH), "from the left", dir);
    await steps.conversation(page);
    assert.equal(await read(page, ".tl .root p, .bub", ARABIC), "from the right", dir);
    // Chrome does not say where the letters of a field are: only that it goes by them.
    assert.equal(await page.locator("textarea.say").evaluate(e => getComputedStyle(e).unicodeBidi), "plaintext", dir);
  }
});
