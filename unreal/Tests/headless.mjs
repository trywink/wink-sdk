// Preload only in the subprocess test. Exercise the shipped entry point without opening a desktop window.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");
const launch = chromium.launchPersistentContext.bind(chromium);
chromium.launchPersistentContext = async (directory, options) => {
  const root = process.env.WINK_TEST_HOME;
  assert.equal(directory, join(root, ".trywink-unreal", process.env.WINK_TEST_PROJECT));
  assert.equal(options.chromiumSandbox, true);
  assert.equal(options.serviceWorkers, "block");
  const browser = await launch(directory, { ...options, headless: true, offline: true });
  let attempts = 0;
  await browser.route("**/*", route => {
    attempts++;
    return route.abort();
  });
  await browser.routeWebSocket(/.*/, socket => {
    attempts++;
    return socket.close();
  });

  // Report the last visible frame even when the decoder rejects the next one.
  // The parent checks this independently of the exit code and the game's stdout protocol.
  const close = browser.close.bind(browser);
  browser.close = async () => {
    let report;
    try {
      const [page] = browser.pages();
      const mark = page.locator('[data-option="mark"]');
      const markVisible = await mark.waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);
      const canvas = page.locator("#unreal-canvas");
      await canvas.waitFor({ state: "visible", timeout: 5000 });
      report = await canvas.evaluate(image => ({
        width: image.width,
        height: image.height,
        pixels: [...image.getContext("2d").getImageData(0, 0, 2, 1).data],
        sent: JSON.parse(localStorage.getItem("wink-sent") || "[]").length,
      }));
      report.markVisible = markVisible;
    } finally {
      await close();
    }
    await writeFile(join(root, "viewport.json"), JSON.stringify({ ...report, attempts }), { flag: "wx" });
  };
  return browser;
};
