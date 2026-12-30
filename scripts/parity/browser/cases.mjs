// The required examples for browser.mjs. Run that gate to verify the complete result.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { winkCloud } from "../../../web/packages/web/dev-server.mjs";

const web = fileURLToPath(new URL("../../../web/", import.meta.url));
const fixtures = fileURLToPath(new URL("./", import.meta.url));
const { chromium } = createRequire(join(web, "package.json"))("playwright");
const examples = {
  html: "/wink/",
  vite: "/__wink/",
  "next-app": "/api/wink/",
  "next-pages": "/api/wink/",
};
const actions = [
  ["capture", "Capture", false],
  ["record", "Record screen", false],
  ["draw", "Draw", false],
  ["erase", "Erase strokes", true],
  ["chat", "Chat", false],
  ["queue", "Inbox", false],
  ["mark", "Close", false],
];

let browser;
before(async () => {
  const entries = await readdir(join(web, "examples"), { withFileTypes: true });
  const consumers = entries.filter(entry => entry.isDirectory() && entry.name !== "node_modules").map(entry => entry.name);
  assert.deepEqual(consumers.sort(), Object.keys(examples).sort(), "Every web example needs the same browser scenario.");
});
// The file may register no tests. A browser started by a file hook could then outlive the runner.
beforeEach(async () => {
  browser ??= await chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
  });
});
after(() => browser?.close());

async function copyExample(name, root) {
  const skip = new Set([".next", "node_modules", "dist", "vendor", ".env"]);
  await cp(join(web, "examples", name), root, {
    recursive: true,
    filter: path => !skip.has(basename(path)) && !basename(path).startsWith(".env."),
  });
  if (name === "html") return;
  const modules = join(root, "node_modules");
  await mkdir(modules);
  await symlink(join(web, "node_modules", "@trywink"), join(modules, "@trywink"), "dir");
  const manifest = async dir => JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  if (name === "vite") {
    assert.equal((await manifest(root)).devDependencies.vite, (await manifest(web)).devDependencies.vite);
    return;
  }
  const { dependencies } = await manifest(fixtures);
  assert.deepEqual((await manifest(root)).dependencies, dependencies, "Keep the fixture lock in sync with both Next examples.");
  for (const dependency of Object.keys(dependencies)) {
    await symlink(join(fixtures, "node_modules", dependency), join(modules, dependency), "dir");
  }
}

async function serve(name, root, run) {
  const child = fork(join(fixtures, "server.mjs"), [name], {
    cwd: root,
    execArgv: [],
    env: {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: root,
      NODE_ENV: "development",
      CI: "1",
      NEXT_TELEMETRY_DISABLED: "1",
      npm_config_registry: "http://127.0.0.1:9/", // Next's development version check stays offline.
    },
  });
  const stopped = once(child, "exit");
  try {
    const [origin] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(90_000) }),
      stopped.then(([code]) => assert.fail(name + " failed to start, exit " + code)),
    ]);
    await run(origin);
  } finally {
    child.kill();
    await stopped;
  }
}

// The first visit runs the actual example and the shipped transport. A fresh profile offers Connections.
// On reload, restore a synthetic link for this exact project. Only the local transport module is substituted.
async function open(page, origin, name, root) {
  const prefix = examples[name];
  const script = origin + prefix + "wink.js";
  const sealed = origin + prefix + (name === "html" ? "wink-sealed.js" : "wink-sealed.mjs");
  const errors = [];
  let simulate = false;
  page.on("pageerror", error => errors.push(error.message));
  await page.context().route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      errors.push("Blocked external request to " + url.origin);
      return route.abort();
    }
    if (simulate && url.href === sealed) {
      return route.fulfill({ path: join(fixtures, "transport.mjs"), contentType: "text/javascript" });
    }
    return route.continue();
  });
  await page.context().routeWebSocket(/.*/, socket => {
    const url = new URL(socket.url());
    if (url.origin === origin.replace("http:", "ws:")) return void socket.connectToServer();
    errors.push("Blocked external WebSocket to " + url.origin);
    return socket.close();
  });
  const loaded = [];
  page.on("response", response => {
    if (response.ok() && [script, sealed].includes(response.url())) loaded.push(response.url());
  });
  const response = await page.goto(origin);
  assert.equal(response.status(), 200);
  await page.locator('#wink-root [data-option="mark"][aria-haspopup="dialog"]').waitFor();
  assert.equal(await page.locator("#wink-root").count(), 1);
  const icon = page.locator('#wink-root [data-option="mark"] .face.mk svg');
  assert.ok(await icon.evaluate(svg => svg.checkVisibility({ checkOpacity: true })), "The mark must be visible.");
  assert.deepEqual(loaded, [script, sealed]);
  assert.deepEqual(errors, []);
  const project = name === "html" ? prefix : createHash("sha256").update(root).digest("hex").slice(0, 16);
  const channel = "11".repeat(16);
  const key = "wink-cloud-channel:" + winkCloud + "#" + project;
  await page.evaluate(([key, channel]) => localStorage.setItem(key, channel), [key, channel]);
  simulate = true;
  await page.reload();
  await page.locator('#wink-root [data-option="mark"][aria-label="Instructions"]').waitFor();
  assert.deepEqual(loaded, [script, sealed, script, sealed]);
  const expected = { channel, relay: winkCloud, connected: true, writes: [] };
  const verify = async () => {
    assert.equal(await page.locator("#wink-root").count(), 1);
    assert.deepEqual(await page.evaluate(() => window.parityTransport), expected);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("wink-sent") || "[]")), []);
    assert.deepEqual(errors, []);
  };
  await verify();
  return verify;
}

async function exercise(page) {
  const root = page.locator("#wink-root");
  const button = id => root.locator(`[data-option="${id}"]`);
  const mark = button("mark");
  const bar = root.locator(".dock.open .bar");
  const busy = () => page.evaluate(() => window.Wink.busy());
  const ink = () => root.locator("canvas.ink").evaluate(canvas => canvas.getContext("2d").getImageData(400, 300, 1, 1).data[3]);
  await mark.click();
  await bar.waitFor();
  await bar.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
  const actual = await root
    .locator(".dock button[data-option]:visible")
    .evaluateAll(buttons =>
      buttons
        .filter(button => button.checkVisibility({ checkOpacity: true }))
        .map(button => [button.dataset.option, button.getAttribute("aria-label"), button.disabled]),
    );
  assert.deepEqual(actual, actions, "Every example must offer the same six actions and the mark.");
  assert.equal(await ink(), 0);
  await button("draw").click();
  await root.locator("canvas.ink.on").waitFor();
  assert.equal(await busy(), true);
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(500, 300, { steps: 10 });
  await page.mouse.up();
  assert.ok((await ink()) > 0, "The pointer stroke must paint the middle of its path.");
  await mark.click();
  await button("erase").click();
  assert.equal(await ink(), 0);
  assert.equal(await busy(), false);
  await mark.click();
  assert.equal(await button("erase").isDisabled(), true);
  for (const [action, panel, close] of [
    ["chat", ".compose.shown", "close-card"],
    ["queue", ".sheet.shown", "close-queue"],
    ["capture", ".zonepick", "zone-cancel"],
    ["record", ".zonepick", "zone-cancel"],
  ]) {
    await button(action).click();
    await root.locator(panel).waitFor();
    assert.equal(await busy(), true, action);
    if (action === "chat") await root.locator(".compose textarea").fill("Offline draft");
    if (action === "queue") assert.equal(await root.locator(".sheet .row").count(), 0);
    await button(close).click();
    await root.locator(panel).waitFor({ state: "hidden" });
    assert.equal(await busy(), false, action);
  }
  await mark.click();
  await bar.waitFor();
  await mark.click();
  await root.locator(".bar").waitFor({ state: "hidden" });
}

for (const name of Object.keys(examples)) {
  test(name, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "wink-parity-" + name + "-")));
    try {
      await copyExample(name, root);
      await serve(name, root, async origin => {
        const context = await browser.newContext({ locale: "en-US", serviceWorkers: "block", reducedMotion: "reduce" });
        try {
          const page = await context.newPage();
          page.setDefaultTimeout(20_000);
          page.setDefaultNavigationTimeout(90_000);
          const verify = await open(page, origin, name, root);
          await exercise(page);
          // A dismissed overlay must give pointer input back to the host application.
          if (name.startsWith("next-")) await page.getByLabel("Title", { exact: true }).click();
          else await page.getByLabel("Coffee", { exact: true }).check();
          await verify();
        } finally {
          await context.close();
        }
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
}
