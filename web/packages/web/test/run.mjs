// The web SDK's tests: wink.js in a headless Chrome, driven through the transport interface.
// `npm test` in web/ (or `node test/run.mjs` here). Chrome is found at $CHROME, else where it installs on macOS, else as
// google-chrome, google-chrome-stable, chromium or chromium-browser on the PATH. Without it nothing here runs, and the
// command fails saying so: these checks are not skipped quietly. A file's name as an argument runs that page alone.
//
// Each page is wink.js, built from src/, plus one file of checks, which can wait at the pace of the browser (settle.js).
// Most get a copy with a test transport in place of the one the overlay would make (source.mjs: nothing test-only is in
// the SDK); nowhere.js gets wink.js as it ships. Each browser has its own temporary directory, profile and debugging port.
// Set WINK_WEB_WORKERS=1 for the original sequential order.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSync } from "esbuild";
import { shipped, source } from "./source.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const app of ["Google Chrome", "Chromium", "Google Chrome for Testing"]) {
    const bin = `/Applications/${app}.app/Contents/MacOS/${app}`;
    if (fs.existsSync(bin)) return bin;
  }
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try {
      return execFileSync("which", [name], { encoding: "utf8" }).trim();
    } catch {}
  }
  return null;
}

const settle = fs.readFileSync(path.join(here, "settle.js"), "utf8");
const links = JSON.stringify(JSON.parse(fs.readFileSync(path.join(here, "..", "..", "..", "..", "ui", "links.json"), "utf8")).cases);
const { outputFiles } = buildSync({
  stdin: { contents: 'export * from "./measure.mjs"; export * from "./media.mjs";', resolveDir: path.join(here, "..", "transport") },
  bundle: true,
  format: "esm",
  write: false,
});
const media = Buffer.from(outputFiles[0].contents).toString("base64");
const pages = [
  { name: "transport.js", js: `window.__links = ${links};\n` + source, hash: "" },
  { name: "nowhere.js", js: shipped, hash: "" },
  { name: "cloud.js", js: shipped, hash: "" },
  { name: "status.js", js: shipped, hash: "", resizes: true },
  ...[
    "rename",
    "twoTabs",
    "launchFails",
    "revoked",
    "otherDevice",
    "newPairing",
    "pastReset",
    "anotherDay",
    "inbox",
    "storageFull",
    "damaged",
  ].map(name => ({ name: "panel.js", js: shipped, hash: "#" + name })),
  { name: "recording.js", js: source, hash: "#screen" },
  { name: "recording.js", js: source, hash: "#page", resizes: true },
  { name: "queue-media.js", js: source, hash: "", resizes: true },
  { name: "region.js", js: source, hash: "" },
  { name: "page-region.js", js: source, hash: "" },
  { name: "tab-region.js", js: source, hash: "", capture: true }, // Chrome's own capture of its tab
  ...["found", "again", "refused"].map(part => ({ name: "window-region.js", js: source, hash: "#" + part, capture: true })),
  { name: "tab-whole.js", js: source, hash: "", capture: true },
  { name: "voice.js", js: source, hash: "" },
  { name: "bar-size.js", js: source, hash: "", capture: true },
  { name: "letters.js", js: source, hash: "", resizes: true },
  { name: "measure.js", js: 'window.testMedia = import("data:text/javascript;base64,' + media + '");', hash: "" },
];
const asked = process.argv[2],
  chosen = pages.filter(p => !asked || [p.name, p.name + p.hash].includes(asked));
if (!chosen.length) {
  console.error(`No page is called ${asked}.`);
  process.exit(2);
}

const chromePath = findChrome();
if (!chromePath || !fs.existsSync(chromePath)) {
  console.error(
    `No Chrome found${chromePath ? " at " + chromePath : ""}: set CHROME to a Chrome or Chromium binary. The web SDK's tests need one; none of them ran.`,
  );
  process.exit(2);
}

// Keep real captures in one profile so that a second capture cannot overlap a resize.
// The other pages use a separate profile. Start the longest pages first in each.
// A named reproduction or WINK_WEB_WORKERS=1 uses the original sequential order.
const sequential = asked || process.env.WINK_WEB_WORKERS === "1";
const queues = sequential ? [chosen] : [[], []];
if (!sequential) {
  const slow = [
    "queue-media.js",
    "bar-size.js",
    "window-region.js#refused",
    "recording.js#screen",
    "tab-region.js",
    "transport.js",
    "recording.js#page",
    "status.js",
  ];
  const priority = page => {
    const index = slow.indexOf(page.name + page.hash);
    return index < 0 ? slow.length : index;
  };
  for (const page of chosen) queues[page.capture ? 0 : 1].push(page);
  for (const queue of queues) queue.sort((a, b) => priority(a) - priority(b));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function run(pending) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wink-web-test-"));
  const profile = path.join(dir, "profile");
  // With the GPU: without it Chrome does not sharpen a cropped tab, and tab-region.js would check nothing.
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--auto-accept-this-tab-capture",
      "--auto-select-tab-capture-source-by-title=Another tab", // for a page that does not ask for its own
      "--autoplay-policy=no-user-gesture-required", // a script's click is not a person's, and voice needs an audio context
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let startupError;
  chrome.once("error", error => {
    startupError = error;
  });
  let failed = false;
  try {
    let port;
    for (let i = 0; i < 600 && !port; i++) {
      await sleep(100);
      if (startupError) throw startupError;
      try {
        port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
      } catch {}
    }
    if (!port) throw new Error(`${chromePath} did not start`);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const own = targets.find(t => t.type === "page"),
      ws = new WebSocket(own.webSocketDebuggerUrl);
    const tab = async (what, method = "GET") => {
      try {
        return await (await fetch(`http://127.0.0.1:${port}/json/${what}`, { method })).json();
      } catch {}
    }; // some answer no JSON
    await new Promise(r => ws.addEventListener("open", r));
    let n = 0;
    const waiting = new Map();
    ws.addEventListener("message", e => {
      const m = JSON.parse(e.data);
      if (waiting.has(m.id)) {
        waiting.get(m.id)(m.result);
        waiting.delete(m.id);
      }
    });
    const call = (method, params = {}) =>
      new Promise(r => {
        const id = ++n;
        waiting.set(id, r);
        ws.send(JSON.stringify({ id, method, params }));
      });
    for (const page of pending) {
      const checks = fs.readFileSync(path.join(here, page.name), "utf8");
      const label = ["recording.js", "panel.js", "window-region.js"].includes(page.name) ? page.name + "-" + page.hash.slice(1) : page.name;
      const file = path.join(dir, label + ".html");
      fs.writeFileSync(
        file,
        `<!doctype html><html><head><meta charset="utf-8"><title>running</title></head><body>
<pre id="out"></pre>
<script>${settle}</script>
<script>${page.js.replace(/<\/script/g, "<\\/script")}</script>
<script>${checks.replace(/<\/script/g, "<\\/script")}</script></body></html>`,
      );
      // The pages share an origin, and Wink keeps what waits to go in IndexedDB too: each starts with nothing.
      await call("Emulation.clearDeviceMetricsOverride");
      await call("Page.setFontSizes", { fontSizes: { standard: 16 } });
      await call("Page.navigate", { url: "about:blank" });
      await call("Storage.clearDataForOrigin", { origin: "file://", storageTypes: "all" });
      await call("Page.navigate", { url: "file://" + file + page.hash });
      let text = "",
        beside;
      for (let i = 0; i < 3000; i++) {
        // the checks wait in real time, up to five minutes a page
        await sleep(100);
        const r = await call("Runtime.evaluate", {
          expression: "[document.title, (document.getElementById('out')||{}).textContent||''].join('\\n')",
          returnByValue: true,
          userGesture: !!page.capture,
        });
        text = r?.result?.value || "";
        // A page cannot resize its window: it asks here, by its title («resize», or «resize 844 340»).
        const asked = (page.capture || page.resizes) && /^resize(?: (\d+) (\d+))?\n/.exec(text);
        if (asked) {
          await call("Emulation.setDeviceMetricsOverride", {
            width: +(asked[1] || 1000),
            height: +(asked[2] || 500),
            deviceScaleFactor: 1,
            mobile: false,
          });
          await call("Runtime.evaluate", { expression: "document.title = 'resized'" });
        }
        const letters = page.resizes && /^letters (\d+)\n/.exec(text); // the size of letter chosen in the browser, the same way
        if (letters) {
          await call("Page.setFontSizes", { fontSizes: { standard: +letters[1] } });
          await call("Runtime.evaluate", { expression: "document.title = 'chosen'" });
        }
        const scale = page.capture && /^scale ([\d.]+)\n/.exec(text); // and enlarged with two fingers, the same way
        if (scale) {
          await call("Emulation.setPageScaleFactor", { pageScaleFactor: +scale[1] });
          await call("Runtime.evaluate", { expression: "document.title = 'scaled'" });
        }
        if (page.capture && text.startsWith("beside\n")) {
          // and another tab beside it, with this one in front
          const other = path.join(dir, "another.html");
          if (!beside)
            fs.writeFileSync(
              other,
              `<!doctype html><title>Another tab</title><body style="margin:0;background:blue;color:white"><p id="n"></p><script>setInterval(() => { document.getElementById("n").textContent = performance.now(); }, 50);</script>`,
            );
          beside ??= await tab("new?" + encodeURI("file://" + other), "PUT");
          for (let j = 0; j < 100 && (await tab("list"))?.find(t => t.id === beside.id)?.title !== "Another tab"; j++) await sleep(50); // it is chosen by its title
          await tab("activate/" + own.id);
          await call("Runtime.evaluate", { expression: "document.title = 'opened'" });
        }
        if (text.startsWith("done\n")) break;
      }
      if (beside) {
        await tab("close/" + beside.id);
        await tab("activate/" + own.id);
      }
      const passed = text.startsWith("done\n") && /\nALL PASSED \(/.test(text);
      if (!passed) failed = true;
      console.log(`# ${label}\n` + (text.startsWith("done\n") ? text.slice(5) : text + "\nFAILED: did not finish") + "\n");
    }
    ws.close();
  } finally {
    chrome.kill();
    await sleep(300);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return failed;
}

// Wait for both profiles to be cleaned up even if one browser could not start.
const profiles = queues.filter(queue => queue.length);
const results = [];
if (process.env.WINK_WEB_SERIAL_PROFILES === "1") {
  for (const profile of profiles) results.push(...(await Promise.allSettled([run(profile)])));
} else {
  results.push(...(await Promise.allSettled(profiles.map(run))));
}
for (const result of results) {
  if (result.status === "rejected") {
    console.error(result.reason);
    process.exitCode = 2;
  } else if (result.value) process.exitCode ||= 1;
}
