// A field of the page with the focus while the mark, the bar and the area are touched: what the page shows only with it
// has to be in the capture. In Chrome, and in the Firefox and WebKit of Playwright where they are installed.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { chromium, firefox, webkit } from "playwright";
import { source } from "./source.mjs";

const APP = `<!doctype html><title>App</title><form><input id="many" style="margin:60px 20px 0;height:40px"></form><p id="wrong" hidden>Only whole numbers</p>
  <iframe id="frame" srcdoc="<input>" style="width:200px;height:60px"></iframe>
  <script>many.onfocus = () => { wrong.hidden = false; }; many.onblur = () => { wrong.hidden = true; };
  document.forms[0].onsubmit = e => { e.preventDefault(); wrong.textContent = "Sent"; };</script>`;

for (const [name, engine] of Object.entries({ chrome: chromium, firefox, webkit })) {
  const skip = name !== "chrome" && !fs.existsSync(engine.executablePath()) && "not installed here";
  for (const hasTouch of name === "firefox" ? [false] : [false, true])
    test(`${name}: a field keeps its focus until the capture, with ${hasTouch ? "a finger" : "a mouse"}`, {
      skip,
      timeout: 60_000,
    }, async t => {
      const browser = await engine.launch(name === "chrome" ? { channel: "chrome" } : {});
      t.after(() => browser.close());
      const page = await browser.newPage({ viewport: { width: 420, height: 760 }, hasTouch });
      page.setDefaultTimeout(15_000);
      await page.route("https://wink.test/", route => route.fulfill({ contentType: "text/html", body: APP }));
      await page.goto("https://wink.test/");
      await page.evaluate(() => {
        window.sent = [];
        window.__testTransport = () => ({
          connect() {},
          async refresh() {
            return true;
          },
          reachable: true,
          async edit() {
            return "accepted";
          },
          async withdraw() {
            return "accepted";
          },
          async send(m, files) {
            sent.push({ view: m.view, page: await files.find(([n]) => n === "page.html")[1].text() });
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
      const press = async what => {
        const at = page.locator(what).first();
        await (hasTouch ? at.tap() : at.click());
      };
      const option = name => press(`#wink-root [data-option="${name}"]`);
      const focused = () => page.evaluate(() => document.activeElement.id);
      for (const area of [false, true]) {
        await press("#many");
        await option("mark");
        assert.equal(await focused(), "many", "the mark");
        await option("capture");
        assert.equal(await focused(), "many", "the bar");
        if (area && !hasTouch) {
          await page.mouse.move(10, 50);
          await page.mouse.down();
          await page.mouse.move(300, 160, { steps: 4 });
          assert.equal(await focused(), "many", "the area");
          await page.mouse.up();
        } else await option("zone-whole");
        const words = page.locator("#wink-root .compose textarea");
        await words.waitFor();
        await page.waitForFunction(() => document.activeElement.id === "wink-root"); // what is written goes to the card
        await words.fill("Look");
        await option("send");
        await page.waitForFunction(n => sent.length === n, area ? 2 : 1);
        const { page: copy, view } = await page.evaluate(() => sent.at(-1));
        assert.match(copy, /<p id="wrong">Only whole numbers/, "what the page says is in the capture");
        if (area && !hasTouch) assert.deepEqual(view.zone, { x: 10, y: 50, width: 290, height: 110 });
      }
      // The picker still answers to its keys, which do nothing in the page.
      if (!hasTouch) {
        const picking = page.locator("#wink-root .zonepick"),
          capture = page.locator('#wink-root [data-option="capture"]').first();
        for (const inside of ["#many", "#frame"]) {
          await (inside === "#frame" ? page.frameLocator(inside).locator("input").click() : press(inside));
          await option("mark");
          await option("capture");
          await page.keyboard.press("Escape");
          await picking.waitFor({ state: "hidden" });
          assert.ok(await capture.isVisible(), "Escape gives the bar back");
          if (inside === "#many") assert.equal(await focused(), "many", "Escape");
          await option("capture");
          await page.keyboard.press("Enter");
          await page.locator("#wink-root .compose textarea").waitFor();
          await option("discard");
        }
        assert.equal(await page.locator("#wrong").textContent(), "Only whole numbers", "the form was not sent");
      }
      // With nothing of the page focused, the focus goes to Wink.
      await page.evaluate(() => document.activeElement.blur());
      await option("mark");
      await option("capture");
      assert.equal(await page.evaluate(() => document.getElementById("wink-root").shadowRoot.activeElement?.dataset.option), "zone-whole");
    });
}
