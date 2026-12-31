import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { listen, readFrame } from "../bridge/native.mjs";
import { cloud, computer } from "./peer.mjs";

const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");
const origin = "https://wink.invalid";
const assets = new URL("../wink/build/generated/winkAssets/dev.trywink/", import.meta.url);
const serial = process.env.WINK_TEST_EMULATOR;

function adb(...args) {
  const port = process.env.ANDROID_ADB_SERVER_PORT ?? "5037";
  return execFileSync("adb", ["-P", port, "-s", serial, ...args], { encoding: "utf8" }).trim();
}

// Only attach to the example in a dedicated, disconnected emulator. Never attach to a user's phone or browser.
async function emulator(t) {
  assert.match(serial, /^emulator-\d+$/);
  assert.equal(adb("shell", "getprop", "ro.kernel.qemu"), "1");
  assert.match(adb("shell", "dumpsys", "connectivity"), /Active default network: none/);
  const pid = adb("shell", "pidof", "dev.trywink.example");
  assert.match(pid, /^\d+$/);
  const port = adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid);
  t.after(() => adb("forward", "--remove", "tcp:" + port));
  const address = "http://127.0.0.1:" + port;
  const version = await (await fetch(address + "/json/version")).json();
  assert.equal(version["Android-Package"], "dev.trywink.example");
  const browser = await chromium.connectOverCDP(address);
  t.after(() => browser.close());
  const page = browser
    .contexts()[0]
    .pages()
    .find(page => page.url() === origin + "/index.html");
  assert.ok(page, "The example must be open");
  assert.equal(await page.evaluate(() => localStorage.length), 0, "Use a fresh example installation");
  return page;
}

function simulatedAndroid({ microphone = false }) {
  const app = { name: "Wink sample", bundleId: "dev.trywink.example", version: "1.0", build: "1" };
  const device = { model: "Testing tablet", system: "Android 17", locale: "es-ES" };
  if (microphone) {
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        async getUserMedia() {
          const context = new AudioContext();
          const sink = context.createMediaStreamDestination();
          const tone = context.createOscillator();
          tone.connect(sink);
          tone.start();
          await context.resume();
          window.sourceTrack = sink.stream.getAudioTracks()[0];
          return sink.stream;
        },
      },
    });
  }
  window.WinkAndroid = {
    failures: [],
    async postMessage(message) {
      const reply = data => this.onmessage({ data });
      if (message === "ready") return reply(JSON.stringify({ app, device, metadata: { screen: "Counter" }, microphone }));
      if (message.startsWith("{")) {
        this.controls = JSON.parse(message);
        return;
      }
      if (message === "unsupported" || message.startsWith("unsupported:")) {
        this.failures.push(message);
        return;
      }
      const [kind, id] = message.split(":");
      const respond = bytes => {
        const data = new ArrayBuffer(4 + bytes.length);
        new DataView(data).setUint32(0, Number(id));
        new Uint8Array(data, 4).set(bytes);
        reply(data);
      };
      if (this.protected) return respond([]);
      const picture = document.createElement("canvas");
      picture.width = 720;
      picture.height = 1600;
      const drawing = picture.getContext("2d");
      drawing.fillStyle = "#224466";
      drawing.fillRect(0, 0, 720, 1600);
      drawing.fillStyle = "white";
      drawing.fillRect(300, 740, 120, 120);
      const blob = await new Promise(resolve => picture.toBlob(resolve, kind === "frame" ? "image/jpeg" : "image/png"));
      respond(new Uint8Array(await blob.arrayBuffer()));
    },
  };
}

async function desktop(t, options) {
  const browser = await chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 2, locale: "es-ES", hasTouch: true });
  await page.addInitScript(simulatedAndroid, options);
  return page;
}

async function fixture(t, options = {}) {
  const page = await (serial ? emulator(t) : desktop(t, options));
  page.setDefaultTimeout(12000);
  const peer = await computer();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.context().routeWebSocket(/.*/, socket => {
    assert.ok(socket.url().startsWith("wss://cloud.trywink.dev/"));
    peer.connect(socket);
  });
  await page.route("**/*", async route => {
    try {
      const url = new URL(route.request().url());
      if (url.origin === cloud) return await peer.respond(route);
      assert.equal(url.origin, origin);
      if (serial) return await route.continue();
      const file = new URL(url.pathname.slice(1), assets);
      assert.ok(file.href.startsWith(assets.href));
      return await route.fulfill({ path: fileURLToPath(file) });
    } catch (error) {
      errors.push(error.message);
      await route.abort();
    }
  });
  if (serial) await page.reload();
  else await page.goto(origin + "/index.html");
  const control = key => page.locator("[data-option=" + key + "]");
  await control("mark").waitFor();
  t.after(() => assert.deepEqual(errors, []));
  return { page, peer, control };
}

async function link({ page, peer, control }) {
  const mark = control("mark");
  assert.equal(await mark.getAttribute("title"), "Wink · Connections");
  await mark.click();
  await page.locator(".pairAction").click();
  const digits = page.locator(".digits input");
  assert.equal(await digits.getAttribute("aria-label"), "Six-digit pairing code");
  await digits.fill("123456");
  assert.equal(await page.locator(".match b").textContent(), peer.number);
  await page.locator(".agree").click();
  await page.locator(".enrol").waitFor({ state: "hidden" });
  await page.locator(".dismiss").click();
  assert.equal(peer.sessions, 1);
}

async function sent(peer, index) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (peer.sent[index]) return peer.sent[index];
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail("No delivery to the local computer");
}

test("Android pairs, seals the app, language, screen and device, and opens the computer's signed reply", async t => {
  const fixtureState = await fixture(t);
  const { page, peer, control } = fixtureState;
  await transferWorker(page);
  await link(fixtureState);
  const words = "¿Dónde está el contador? 👋";
  await control("mark").click();
  await control("chat").click();
  await page.locator(".compose textarea").fill(words);
  await control("send").click();
  const { manifest } = await sent(peer, 0);
  assert.deepEqual(manifest.app, { name: "Wink sample", bundleId: "dev.trywink.example", version: "1.0", build: "1" });
  assert.equal(manifest.text, words);
  assert.deepEqual(manifest.metadata, { screen: "Counter" });
  if (serial) {
    assert.equal(manifest.device.model, adb("shell", "getprop", "ro.product.model"));
    assert.equal(manifest.device.system, "Android " + adb("shell", "getprop", "ro.build.version.release"));
    assert.equal(manifest.device.locale, await page.evaluate(() => navigator.language));
  } else assert.deepEqual(manifest.device, { model: "Testing tablet", system: "Android 17", locale: "es-ES" });
  await peer.reply(manifest.id);
  await page.waitForFunction(() => localStorage.getItem("wink-receipts")?.includes("Android received."));
  const previous = peer.sessions;
  await page.reload();
  await page.waitForFunction(() => document.getElementById("wink-root")?.shadowRoot.querySelector(".mark")?.title === "Instructions");
  await takePicture(fixtureState);
  // A core that sleeps until its first delivery need not sign in at page load.
  assert.ok(peer.sessions > previous);
  await recordVideo(fixtureState);
  if (!serial) await checkProtectedWindow(fixtureState);
});

async function drag(page, from, to) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 10 });
  await page.mouse.up();
}

async function takePicture({ page, control, peer }) {
  await control("mark").click();
  await control("draw").click();
  const { width, height, density } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, density: devicePixelRatio }));
  const x = Math.floor(width / 2);
  const y = Math.floor(height / 2);
  await drag(page, [x - 70, y - 70], [x + 60, y - 45]);
  await control("mark").click();
  await control("capture").click();
  // Aim at the centers of the first and last CSS pixels. At fractional densities WebView
  // can deliver a point just beyond an integer edge, and capture includes every touched pixel.
  await drag(page, [x - 99.5, y - 99.5], [x + 99.5, y + 99.5]);
  await page.getByText("Capture ready", { exact: true }).waitFor();
  assert.equal(await control("voice").isVisible(), false);
  await page.locator(".compose .hthumb:not(.note)").click();
  await page.waitForFunction(() => document.getElementById("wink-root").shadowRoot.querySelector(".viewer img")?.naturalWidth > 0);
  await control("close-attachment").click();
  await control("send").click();
  const { manifest, files } = await sent(peer, 1);
  assert.deepEqual(
    manifest.attachments.map(({ name }) => name),
    ["capture.png"],
  );
  assert.deepEqual(manifest.view.zone, { x: x - 100, y: y - 100, width: 200, height: 200 });
  assert.equal(manifest.view.width, width);
  assert.equal(manifest.view.height, height);
  assert.equal(manifest.view.scale, density);
  assert.equal(manifest.view.url, undefined);
  const bytes = files[0];
  assert.equal(Buffer.from(bytes.slice(0, 8)).toString("hex"), "89504e470d0a1a0a");
  const pixels = await page.evaluate(async encoded => {
    const data = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const image = await createImageBitmap(new Blob([data], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let pink = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i] > 230 && rgba[i + 1] < 100 && rgba[i + 2] > 115 && rgba[i + 2] < 170) pink++;
    }
    // The sample's counter (or the mock's white square) is in the middle, clear of the stroke.
    let darkest = 255;
    let lightest = 0;
    for (let row = Math.floor(canvas.height * 0.44); row < canvas.height * 0.56; ++row) {
      for (let col = 0; col < canvas.width; ++col) {
        const red = rgba[4 * (row * canvas.width + col)];
        darkest = Math.min(darkest, red);
        lightest = Math.max(lightest, red);
      }
    }
    return { width: canvas.width, height: canvas.height, pink, contrast: lightest - darkest };
  }, Buffer.from(bytes).toString("base64"));
  const scale = serial ? Math.min(density, 2048 / Math.max(width, height), Math.sqrt(1048576 / width / height)) : density;
  assert.ok(Math.abs(pixels.width - 200 * scale) < 3 && Math.abs(pixels.height - 200 * scale) < 3, JSON.stringify(pixels));
  assert.ok(pixels.contrast > 80, "A capture must contain the app under the stroke");
  assert.ok(pixels.pink > 100, "A stroke must be in the PNG");
}

async function recordVideo({ page, control, peer }) {
  const before = peer.sent.length;
  await control("mark").click();
  await control("record").click();
  await control("zone-whole").click();
  const pill = page.locator(".pill");
  await pill.waitFor();
  await page.waitForFunction(() => document.getElementById("wink-root").shadowRoot.querySelector(".pill").innerText !== "0:00");
  await pill.click();
  await page.getByText("Recording ready", { exact: true }).waitFor();
  await page.locator(".compose .hthumb:not(.note)").click();
  await page.waitForFunction(() => document.getElementById("wink-root").shadowRoot.querySelector(".viewer video")?.videoWidth > 0);
  await control("close-attachment").click();
  await control("send").click();
  const { manifest, files } = await sent(peer, before);
  assert.equal(manifest.recording.kind, "screen");
  assert.ok(manifest.recording.duration > 0);
  assert.match(manifest.attachments[0].name, /^video\.(webm|mp4)$/);
  assert.ok(files[0].length > 500);
}

async function checkProtectedWindow({ page, control }) {
  await page.evaluate(() => {
    window.WinkAndroid.protected = true;
  });
  await control("mark").click();
  await control("capture").click();
  await control("zone-whole").click();
  await page.locator(".record-error").waitFor();
  assert.equal(await page.locator(".compose.shown").count(), 0);
}

// The real module worker must also be able to read its bundled Wasm file under the WebView's content policy.
async function transferWorker(page) {
  const compressed = await page.evaluate(async () => {
    const worker = new Worker("./transport/generated/pack-worker.mjs", { type: "module" });
    try {
      return await new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), 15000);
        const done = result => {
          clearTimeout(timer);
          resolve(result);
        };
        worker.onerror = worker.onmessageerror = () => done(false);
        worker.onmessage = ({ data }) => done(data instanceof Uint8Array && data.length > 36 && data.length < 8192);
        worker.postMessage({ kind: "raw", blob: new Blob(["x".repeat(8192)]), singlePage: true });
      });
    } finally {
      worker.terminate();
    }
  });
  assert.ok(compressed, "The packaged WinkTransfer worker could not compress a sample");
}

if (!serial) {
  test("The packaged bridge reports an Ed25519 failure without leaking browser text and starts on a capable WebView", async t => {
    const aar = fileURLToPath(new URL("../maven/dev/trywink/wink/0.1.4/wink-0.1.4.aar", import.meta.url));
    const asset = name => execFileSync("unzip", ["-p", aar, "assets/dev.trywink/" + name]);
    const html = asset("index.html");
    const script = asset("android.js");
    const sealed = asset("wink-sealed.mjs");
    for (const unavailable of [true, false]) {
      const page = await desktop(t, {});
      await page.route("**/*", route => {
        const url = route.request().url();
        if (url === origin + "/index.html") return route.fulfill({ contentType: "text/html", body: html });
        if (url === origin + "/android.js") return route.fulfill({ contentType: "text/javascript", body: script });
        if (url === origin + "/wink-sealed.mjs") return route.fulfill({ contentType: "text/javascript", body: sealed });
        return route.abort();
      });
      if (unavailable) {
        await page.addInitScript(() => {
          const generate = crypto.subtle.generateKey.bind(crypto.subtle);
          crypto.subtle.generateKey = async (algorithm, extractable, usages) => {
            if (algorithm === "Ed25519") throw new DOMException("Private browser detail", "NotSupportedError");
            return generate(algorithm, extractable, usages);
          };
        });
      }
      await page.goto(origin + "/index.html");
      await page.waitForFunction(() => window.WinkAndroid.failures.length || window.WinkAndroid.controls);
      assert.deepEqual(await page.evaluate(() => window.WinkAndroid.failures), unavailable ? ["unsupported:ed25519"] : []);
      assert.equal(await page.locator('[data-option="mark"]').isVisible(), !unavailable);
    }
  });

  test("An app with microphone access can send a voice note with a synthetic microphone", async t => {
    const state = await fixture(t, { microphone: true });
    const { page, control, peer } = state;
    await link(state);
    await control("mark").click();
    await control("chat").click();
    // The computer advertises that it handles voice notes in its first signed presence.
    await page.locator(".compose textarea").fill("Test voice support");
    await control("send").click();
    await sent(peer, 0);
    await control("mark").click();
    await control("chat").click();
    await control("voice").click();
    await control("voice-send").waitFor();
    await page.waitForFunction(() => document.getElementById("wink-root").shadowRoot.querySelector(".time").innerText !== "0:00");
    await control("voice-send").click();
    const { manifest, files } = await sent(peer, 1);
    assert.match(manifest.attachments[0].name, /^voice\.(webm|m4a|ogg)$/);
    assert.ok(files[0].length > 100);
    assert.equal(await page.evaluate(() => window.sourceTrack.readyState), "ended");
  });

  test("A lost Android image can be retried without accepting a late success or failure", async t => {
    const writes = [];
    globalThis.window = { WinkAndroid: { postMessage: value => writes.push(value) } };
    t.after(() => delete globalThis.window);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const bridge = window.WinkAndroid;
    const reply = (request, ...bytes) => {
      const data = new ArrayBuffer(4 + bytes.length);
      new DataView(data).setUint32(0, Number(request.split(":")[1]));
      new Uint8Array(data, 4).set(bytes);
      bridge.onmessage({ data });
    };
    listen(
      () => {},
      () => {},
      () => {},
    );
    const lost = assert.rejects(readFrame(false), /timed out/);
    const first = writes.at(-1);
    t.mock.timers.tick(5000);
    await lost;
    const next = readFrame(true);
    next.catch(() => {});
    assert.equal(writes.length, 3, "The retry should reach Android");
    const second = writes.at(-1);
    assert.match(first, /^capture:\d+$/);
    assert.match(second, /^frame:\d+$/);
    assert.notEqual(first.split(":")[1], second.split(":")[1]);
    reply(first, 9);
    reply(first);
    await assert.rejects(readFrame(false), /already in progress/);
    reply(second, 1, 2, 3);
    const image = await next;
    assert.equal(image.type, "image/jpeg");
    assert.deepEqual([...new Uint8Array(await image.arrayBuffer())], [1, 2, 3]);
    const refused = assert.rejects(readFrame(false), /unavailable/);
    reply(writes.at(-1));
    await refused;
  });

  test("A one-frame WebM with no measurable duration never becomes a sendable recording", async t => {
    const state = await fixture(t);
    const { page, control, peer } = state;
    await link(state);
    await page.evaluate(() => window.Wink.task("Test recording support"));
    await sent(peer, 0);
    await page.evaluate(() => {
      // A stalled encoder returns only its initial frame. Use a real VP8 encoder with a manual canvas track.
      const Recorder = window.MediaRecorder;
      window.MediaRecorder = class extends Recorder {
        constructor() {
          const poster = document.createElement("canvas");
          poster.width = poster.height = 32;
          super(poster.captureStream(0), { mimeType: "video/webm;codecs=vp8" });
          this.poster = poster;
        }
        start(slice) {
          this.addEventListener("dataavailable", event => {
            window.videoBytes = (window.videoBytes || 0) + event.data.size;
          });
          this.addEventListener("stop", () => {
            this.stream.getVideoTracks()[0].stop();
            window.MediaRecorder = Recorder;
          });
          super.start(slice);
          this.poster.getContext("2d").fillRect(0, 0, 32, 32);
          this.stream.getVideoTracks()[0].requestFrame();
        }
      };
    });
    await control("mark").click();
    await control("record").click();
    await control("zone-whole").click();
    await page.locator(".pill").waitFor();
    await page.waitForFunction(() => document.getElementById("wink-root").shadowRoot.querySelector(".pill").innerText !== "0:00");
    await page.locator(".pill").click();
    await page.locator(".record-error:not([hidden]), .compose.shown").first().waitFor({ timeout: 20000 });
    assert.ok((await page.evaluate(() => window.videoBytes)) > 100, "The encoder must supply a real frame");
    assert.equal(await page.locator(".compose.shown").count(), 0, "A poster frame alone has no measurable duration");
    assert.ok(await page.locator(".record-error").isVisible());
    assert.equal(peer.sent.length, 1);
    await recordVideo(state);
    assert.equal(peer.sent.length, 2);
  });
}
