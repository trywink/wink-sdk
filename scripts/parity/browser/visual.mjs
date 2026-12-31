// Compare actual overlay pixels in one Chrome process. The host frame and the transport are synthetic.
// This is a relative check against this candidate's web build, not an approved platform screenshot.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { winkCloud } from "../../../web/packages/web/dev-server.mjs";
import { tagFolder } from "../../../web/packages/web/tag-folder.mjs";

const { chromium } = createRequire(new URL("../../../web/package.json", import.meta.url))("playwright");
const transport = fileURLToPath(new URL("./transport.mjs", import.meta.url));
const scenarios = [
  { width: 360, height: 800, scheme: "light" },
  { width: 360, height: 800, scheme: "dark" },
  { width: 1024, height: 768, scheme: "light" },
  { width: 1024, height: 768, scheme: "dark" },
];

// Settle each surface independently. Never retry a difference against the reference.
async function stablePixels(element, label) {
  // Capturing just the element makes Chrome rasterize rounded edges again. Capture
  // the existing viewport, then copy its pixels at integer offsets without scaling.
  const box = await element.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, label);
  let previous;
  let consecutive = 0;
  for (let frame = 0; frame < 8; frame++) {
    assert.deepEqual(await element.boundingBox(), box, label + ": moving target");
    const screen = await element.page().screenshot({ caret: "initial" });
    const pixels = await element.evaluate(async (_, { image, box }) => {
      const source = new Image();
      source.src = "data:image/png;base64," + image;
      await source.decode();
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(box.x + box.width) - Math.floor(box.x);
      canvas.height = Math.ceil(box.y + box.height) - Math.floor(box.y);
      if (box.x < 0 || box.y < 0 || box.x + box.width > source.width || box.y + box.height > source.height)
        throw new Error("Capture outside viewport");
      canvas.getContext("2d").drawImage(source, -Math.floor(box.x), -Math.floor(box.y));
      return canvas.toDataURL();
    }, { image: screen.toString("base64"), box });
    const png = Buffer.from(pixels.split(",")[1], "base64");
    consecutive = previous?.equals(png) ? consecutive + 1 : 1;
    if (consecutive === 3) return png;
    previous = png;
  }
  assert.fail("Unstable pixels: " + label);
}

async function render(browser, family, assets, { width, height, scheme }) {
  const page = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width, height },
    deviceScaleFactor: 1,
    locale: "en-US",
    reducedMotion: "reduce",
    colorScheme: scheme,
  });
  const errors = [];
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", error => errors.push(error.message));
    const android = family === "android";
    const origin = "https://" + family + ".localhost";
    const engine = family === "unity" || family === "unreal";
    const host = engine && (await import(pathToFileURL(resolve(family, family === "unity" ? "Tools~" : "Tools", "browser.mjs"))));
    const sealed = android ? "/wink-sealed.mjs" : "/wink-sealed.js";
    await page.routeWebSocket(/.*/, socket => {
      errors.push("Unexpected socket");
      return socket.close();
    });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || route.request().method() !== "GET") {
        errors.push("Unexpected request");
        return route.abort();
      }
      if (url.pathname === sealed) return route.fulfill({ path: transport, contentType: "text/javascript" });
      if (host) return host.serve(route);
      if (url.pathname === "/" && !android) {
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en"><body><script src="/wink.js" data-project="web"></script></body></html>',
        });
      }
      return route.fulfill({ path: join(assets, url.pathname) });
    });
    const channel = "11".repeat(16);
    const key = "wink-cloud-channel:" + winkCloud + (android ? "" : "#" + family);
    await page.addInitScript(
      ([key, channel, android]) => {
        localStorage.setItem(key, channel);
        window.parityOnline = true;
        if (android) {
          window.WinkAndroid = {
            postMessage(message) {
              if (message === "ready")
                this.onmessage({ data: JSON.stringify({ app: { name: "Parity" }, metadata: {}, microphone: false }) });
              else if (!message.startsWith("{")) throw Error("Unexpected Android bridge event");
            },
          };
        }
      },
      [key, channel, android],
    );
    await page.goto(origin + (android ? "/index.html" : "/"));
    const root = page.locator("#wink-root");
    const button = name => root.locator('[data-option="' + name + '"]');
    await root.locator('[data-option="mark"][aria-label="Instructions"]').waitFor();
    assert.equal(await root.count(), 1);
    // Compare on an identical empty host surface. Never change the overlay styles to achieve a match.
    await page.evaluate(scheme => {
      document.body.style.backgroundColor = scheme === "light" ? "#eeeef2" : "#19191d";
    }, scheme);
    const frames = new Map();
    const capture = async (label, element) => {
      await page.mouse.move(1, 1);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      // The bar, its faces and the dock animate separately. Wait before measuring,
      // including styles scheduled in response to moving the pointer off a control.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.waitForFunction(() => {
        const animations = document.querySelector("#wink-root").shadowRoot.getAnimations();
        return animations.every(animation => animation.playState === "finished" || animation.effect.getTiming().iterations === Infinity);
      });
      const bounds = await element.boundingBox();
      assert.ok(
        bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= height,
        family + ": clipped " + label,
      );
      const png = await stablePixels(element, family + " " + label);
      assert.deepEqual(await element.boundingBox(), bounds, family + ": unstable bounds " + label);
      frames.set(label, { png, bounds });
      return png;
    };
    const mark = button("mark");
    const painted = await capture("mark", mark);
    // Two copies of the same misplaced overlay would agree pixel for pixel.
    // These pages have no safe insets. Web reserves 12 extra pixels on the badge side.
    const checkMark = (label, x, y) => {
      const bounds = frames.get(label).bounds;
      assert.equal(bounds.width, 64, family + ": mark width");
      assert.equal(bounds.height, 64, family + ": mark height");
      assert.ok(Math.abs(bounds.x + 32 - x) <= 1, family + ": mark side at " + label);
      assert.ok(Math.abs(bounds.y + 32 - y) <= 1, family + ": mark height at " + label);
    };
    checkMark("mark", width - 60, height * 0.8);
    const glyph = mark.locator(".face.mk svg");
    const previous = await glyph.evaluate(svg => {
      const previous = svg.getAttribute("style");
      svg.style.setProperty("opacity", "0", "important");
      return previous;
    });
    const empty = await stablePixels(mark, family + " hidden mark");
    assert.ok(!painted.equals(empty), family + ": Wink has no visible glyph");
    await glyph.evaluate((svg, style) => {
      if (style === null) svg.removeAttribute("style");
      else svg.setAttribute("style", style);
    }, previous);
    // Keep the first open on a fresh page independent of any previous drag.
    await mark.click();
    await root.locator(".dock.open .bar").waitFor();
    await capture("first actions", root.locator(".bar"));
    await mark.click();
    await root.locator(".dock.open").waitFor({ state: "detached" });
    await capture("first fold", mark);
    checkMark("first fold", width - 60, height * 0.8);
    const drag = async (label, x, y, expectedX) => {
      // Inspect old class values as well, in case the bar opens and closes in the same frame.
      const monitor = await root.locator(".dock").evaluateHandle(dock => {
        let opened = dock.classList.contains("open");
        const inspect = records => {
          if (records.some(record => record.oldValue?.split(/\s+/).includes("open"))) opened = true;
        };
        const observer = new MutationObserver(inspect);
        observer.observe(dock, { attributeFilter: ["class"], attributeOldValue: true });
        return () => {
          inspect(observer.takeRecords());
          observer.disconnect();
          return opened || dock.classList.contains("open");
        };
      });
      const from = await mark.boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 8 });
      await page.mouse.up();
      await capture(label, mark);
      assert.equal(await monitor.evaluate(stop => stop()), false, family + ": drag opened the bar");
      await monitor.dispose();
      assert.equal(await root.locator(".dock.open").count(), 0, family + ": bar stayed open");
      checkMark(label, expectedX, y);
    };
    const movedY = Math.round(height * 0.35);
    await drag("moved", 90, movedY, 48);
    await mark.click();
    await root.locator(".dock.open .bar").waitFor();
    await capture("moved actions", root.locator(".bar"));
    await mark.click();
    await root.locator(".dock.open").waitFor({ state: "detached" });
    await capture("folded", mark);
    checkMark("folded", 48, movedY);
    assert.ok(frames.get("folded").png.equals(frames.get("moved").png), family + ": folding changed the mark");
    await drag("restored", width - 90, Math.round(height * 0.8), width - 60);
    await button("mark").click();
    await root.locator(".dock.open .bar").waitFor();
    await capture("actions", root.locator(".bar"));
    await button("chat").click();
    await root.locator(".compose.shown textarea").fill("Offline draft");
    const send = button("send");
    assert.ok(await send.isEnabled());
    const visible = await capture("send", send);
    // The same element can be clickable and enabled while the icon has disappeared.
    await send.locator("svg").evaluate(svg => svg.style.setProperty("opacity", "0", "important"));
    const invisible = await stablePixels(send, family + " hidden Send");
    assert.ok(await send.isEnabled(), "The negative control must leave the button enabled");
    assert.ok(!visible.equals(invisible), family + ": Send has no visible icon");
    assert.deepEqual(await page.evaluate(() => window.parityTransport), { channel, relay: winkCloud, connected: true, writes: [] });
    assert.deepEqual(errors, []);
    return frames;
  } finally {
    await page.context().close();
  }
}

export async function compareOverlay(family, assets) {
  assert.ok(["web", "android", "unity", "unreal"].includes(family));
  const folder = await mkdtemp(join(tmpdir(), "wink-visual-"));
  let browser;
  try {
    await tagFolder("web/packages/web", folder);
    browser = await chromium.launch({
      ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
      chromiumSandbox: true,
      args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
    });
    for (const size of scenarios) {
      const reference = await render(browser, "web", folder, size);
      const actual = await render(browser, family, family === "web" ? folder : assets, size);
      for (const [label, expected] of reference) {
        const message = family + " differs from web at " + size.width + ": " + label;
        assert.deepEqual(actual.get(label)?.bounds, expected.bounds, message + " geometry");
        assert.ok(expected.png.equals(actual.get(label).png), message + " pixels");
      }
      console.log("PASS", family, size.width, size.scheme, "mark, drag, fold, actions, Send and invisible icon control");
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}
