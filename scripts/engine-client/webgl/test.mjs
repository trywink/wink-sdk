// Exercise the packaged browser bridge without a relay or access to a physical microphone.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { once } from "node:events";

const { chromium } = createRequire(new URL("../../../web/package.json", import.meta.url))("playwright");
const root = process.argv[2];
if (!root) throw Error("Pass the generated Unity package directory.");
const {
  host: { publicKey, nonce },
  commitment,
} = JSON.parse(await readFile(new URL("../../../docs/vectors/link-3.json", import.meta.url))).links[0];
const calls = [];
const files = new Map();
for (const name of ["WinkUnityClient.jspre", "WinkUnityBridge.jslib"])
  files.set("/" + name, await readFile(join(root, "Plugins/WebGL", name)));
for (const name of ["pack-worker.mjs", "wink_transfer.wasm"])
  files.set("/game/StreamingAssets/Wink/" + name, await readFile(join(root, "Generated~/WebGL", name)));

// Mirror the package resolver for direct checks against the raw recorder bytes.
files.set("/media.mjs", await readFile(new URL("./media.mjs", import.meta.url)));
files.set("/share.js", Buffer.from('export { releaseTracks } from "./media.mjs";'));
files.set("/media-recorder.js", await readFile(new URL("../../../web/packages/web/src/media-recorder.js", import.meta.url)));
for (const name of ["limits.mjs", "mp4-duration.mjs", "webm-duration.mjs"])
  files.set("/" + name, await readFile(new URL("../../../web/packages/web/transport/" + name, import.meta.url)));

const server = createServer((req, res) => {
  if (req.url === "/game/") return res.writeHead(200, { "Content-Type": "text/html" }).end('<script type="importmap">{"imports":{"wink-web/transport/":"/"}}</script><canvas></canvas>');
  if (!files.has(req.url)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": req.url.endsWith(".wasm") ? "application/wasm" : "text/javascript" });
  res.end(files.get(req.url));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || url.protocol === "blob:") return route.continue();
    const op = url.pathname.split("/").pop();
    if (url.origin === "https://example.invalid" && ["claim", "nonce", "peer", "cancel"].includes(op)) {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      calls.push(op);
      return route.fulfill({ json: { claim: { ticket: "test", commitment }, peer: { publicKey, nonce } }[op] || {}, headers });
    }
    errors.push("Unexpected network request");
    return route.abort();
  });
  await page.goto(origin + "/game/");
  await page.evaluate(() => {
    globalThis.Module = { canvas: document.querySelector("canvas"), streamingAssetsUrl: "StreamingAssets" };
    globalThis.LibraryManager = { library: {} };
    globalThis.autoAddDeps = () => {};
    globalThis.mergeInto = Object.assign;
    globalThis.HEAPU8 = new Uint8Array(2 ** 20);
    globalThis.UTF8ToString = p => new TextDecoder().decode(HEAPU8.slice(p, HEAPU8.indexOf(0, p)));
    globalThis.lengthBytesUTF8 = s => new TextEncoder().encode(s).length;
    globalThis.stringToUTF8 = (s, p) => HEAPU8.set(new TextEncoder().encode(s + "\0"), p);
  });
  await page.addScriptTag({ url: "/WinkUnityBridge.jslib" });
  await page.evaluate(() => {
    globalThis.WinkBridge = LibraryManager.library.$WinkBridge;
    if (LibraryManager.library.wink_client_open(0, 0) !== 0) throw Error("Missing client reported success");
  });
  await page.addScriptTag({ url: "/WinkUnityClient.jspre" });
  console.log("Voice cutoff", await checkVoiceCutoff(page));
  await checkEncoderTimeout(page);
  console.log("Voice export", await checkVoiceExport(page, false));
  console.log("Voice fallback", await checkVoiceExport(page, true));
  console.log("Voice WebM", await checkVoiceExport(page, false, true));
  console.log("Voice clock", await checkVoiceClock(page));
  await checkVoiceStart(page);
  const result = await page.evaluate(async () => {
    const api = LibraryManager.library;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const require = (ok, name) => {
      if (!ok) throw Error(name);
    };
    const worker = new Worker("StreamingAssets/Wink/pack-worker.mjs", { type: "module" });
    const blob = new Blob(["test frame\n".repeat(8192)]);
    const packed = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Worker timeout")), 15000);
      worker.onmessage = event => {
        clearTimeout(timer);
        resolve(event.data);
      };
      worker.onerror = () => reject(Error("Worker failed"));
      worker.postMessage({ kind: "raw", blob, singlePage: true });
    });
    require(packed instanceof Uint8Array && packed.length < blob.size, "Wink Transfer did not pack the fixture");
    stringToUTF8("QA-Unity", 32);
    stringToUTF8("https://example.invalid", 128);
    require(api.wink_client_open(32, 128) === 1, "Open");
    let size = 0;
    for (let i = 0; i < 200 && !size; ++i) {
      await sleep(10);
      size = api.wink_client_poll(256, 1);
    }
    require(size < -1 && api.wink_client_poll(256, -size) === -size, "Lossless event retry");
    const first = JSON.parse(UTF8ToString(256));
    require(first.type, "Missing event name");
    require(api.wink_client_pair(0, 0) === 0, "Empty pair code");
    async function waitFor(type, state) {
      for (let i = 0; i < 250; i++) {
        while (api.wink_client_poll(256, 8192) > 0) {
          const event = JSON.parse(UTF8ToString(256));
          if (event.type === type && (!state || event.state === state)) return event;
        }
        await sleep(10);
      }
      throw Error(type);
    }
    if (first.state !== "unpaired") await waitFor("status", "unpaired");
    stringToUTF8("001234", 64);
    require(api.wink_client_pair(64, 32) === 1, "Start pairing");
    const compare = await waitFor("confirm");
    require(/^\d\d( \d\d){3}$/.test(compare.text), "Missing comparison digits");
    require(api.wink_client_confirm(32, 1) === 0, "Unknown attempt");
    stringToUTF8(compare.id, 256);
    require(api.wink_client_confirm(256, 0) === 1, "Cancel pairing");
    await waitFor("error", "pair");
    require(api.wink_video_available() === 1, "Video unavailable");
    require(api.wink_video_begin(128, 96, 12) === 1, "Silent recording");
    const pixels = 128 * 96 * 4;
    for (let i = 0; i < 16; ++i) {
      HEAPU8.fill(32 + i * 10, 1024, 1024 + pixels);
      require(api.wink_video_frame(1024, pixels, i * 84) === 1, "Frame " + i);
      await sleep(84);
    }
    require(api.wink_video_finish(1344) === 1, "Video finish");
    let bytes = 0;
    for (let i = 0; !bytes && i < 100; ++i) {
      await sleep(50);
      bytes = api.wink_video_poll(1024, HEAPU8.length - 1024);
    }
    require(bytes > 64, "Missing video");
    require(api.wink_voice_begin() === 1, "Synthetic microphone");
    async function waitForLevel() {
      for (let i = 0; i < 100; ++i) {
        await sleep(50);
        if (api.wink_voice_next_level() > 0) return;
      }
      throw Error("Missing meter samples");
    }
    await waitForLevel();
    api.wink_voice_cancel();
    require(api.wink_voice_poll(1024, 1024) < 0, "Cancelled voice returned bytes");
    require(api.wink_voice_begin() === 1, "Restart synthetic microphone");
    await waitForLevel();
    const start = performance.now();
    await sleep(2000);
    const elapsed = (performance.now() - start) / 1000;
    require(api.wink_voice_finish() === 1, "Voice finish");
    let voice = 0;
    for (let i = 0; !voice && i < 100; ++i) {
      await sleep(50);
      voice = api.wink_voice_poll(1024, HEAPU8.length - 1024);
    }
    require(voice > 0, "Missing voice");
    const decoder = new OfflineAudioContext(1, 1, 16000);
    const audio = await decoder.decodeAudioData(HEAPU8.slice(1024, 1024 + voice).buffer);
    require(audio.duration >= elapsed * 0.85 && audio.getChannelData(0).some(sample => Math.abs(sample) > 0.001), "Short or silent voice");
    api.wink_client_close();
    return { voice, from: blob.size, to: packed.length, first: first.type, video: bytes };
  });
  assert.deepEqual(calls, ["claim", "nonce", "peer", "cancel"]);
  assert.deepEqual(errors, []);
  console.log(result);
} finally {
  await browser?.close();
  server.close();
}

async function checkVoiceStart(page) {
  await page.evaluate(async () => {
    const api = LibraryManager.library;
    const devices = navigator.mediaDevices;
    const request = devices.getUserMedia.bind(devices);
    const start = MediaRecorder.prototype.start;
    const require = (ok, name) => {
      if (!ok) throw Error(name);
    };
    async function until(done) {
      for (let i = 0; i < 200; i++) {
        if (done()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw Error("Voice start timeout");
    }

    let microphone, grant, started, missedStart;
    let requests = 0;
    let mode = "record";
    devices.getUserMedia = async options => {
      ++requests;
      const stream = await request(options);
      [microphone] = stream.getAudioTracks();
      if (mode === "cancel") await new Promise(resolve => (grant = resolve));
      // A timer after the grant must not run while we still prepare the recorder.
      if (mode === "record") setTimeout(() => (missedStart = !started), 0);
      return stream;
    };
    MediaRecorder.prototype.start = function (...args) {
      if (mode === "error") throw Error("Synthetic recorder error");
      const result = start.apply(this, args);
      if (microphone?.readyState === "live") started = true;
      return result;
    };
    try {
      require(api.wink_voice_available() && requests === 0, "Voice availability requested the microphone");
      require(api.wink_voice_begin() === 1, "Begin preparation");
      api.wink_voice_cancel();
      await new Promise(resolve => setTimeout(resolve, 500));
      require(requests === 0, "Cancelled preparation requested the microphone");
      require(api.wink_voice_begin() === 1, "Start recording");
      await until(() => started && missedStart !== undefined);
      require(!missedStart, "Microphone samples lost while preparing the recorder");
      api.wink_voice_cancel();
      require(microphone.readyState === "ended", "Cancelled capture kept the microphone");

      mode = "cancel";
      require(api.wink_voice_begin() === 1, "Ask permission");
      await until(() => grant);
      api.wink_voice_cancel();
      grant();
      await until(() => microphone.readyState === "ended");
      require(api.wink_voice_poll(1024, 1024) < 0, "Late permission revived a cancelled recording");

      mode = "error";
      microphone = null;
      require(api.wink_voice_begin() === 1, "Start failing recorder");
      await until(() => api.wink_voice_level() < 0);
      require(microphone?.readyState === "ended", "Recorder failure kept the microphone");
    } finally {
      api.wink_voice_cancel();
      devices.getUserMedia = request;
      MediaRecorder.prototype.start = start;
    }
  });
}

async function checkVoiceExport(page, rejectProbe, forceOpus = false) {
  return page.evaluate(async ({ rejectProbe, forceOpus }) => {
    const supported = MediaRecorder.isTypeSupported;
    if (forceOpus && !supported.call(MediaRecorder, "audio/webm;codecs=opus")) return "No Opus encoder";
    const { liveWebMSeconds } = await import("/webm-duration.mjs");
    const { createMedia, exportVoice, supportsVoiceEdits } = await import("/media.mjs");
    const { movieSeconds } = await import("/mp4-duration.mjs");
    const media = rejectProbe || forceOpus ? createMedia(document.querySelector("canvas")) : globalThis.WinkUnityMedia;
    const require = (ok, name) => {
      if (!ok) throw Error(name);
    };
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    async function until(read) {
      for (let n = 0; n < 200; n++) {
        const value = read();
        if (value) return value;
        await sleep(20);
      }
      throw Error("No voice export");
    }
    const devices = navigator.mediaDevices;
    const request = devices.getUserMedia.bind(devices);
    const start = MediaRecorder.prototype.start;
    const chunks = [];
    const probe = [];
    const connect = AudioNode.prototype.connect;
    const schedule = AudioParam.prototype.setValueAtTime;
    let track, started, cutoff, gate, metered, recorder;
    AudioParam.prototype.setValueAtTime = function (value, time) {
      if (value === 0 && track?.readyState === "live") cutoff = { parameter: this, time };
      return schedule.call(this, value, time);
    };
    AudioNode.prototype.connect = function (destination, ...args) {
      if (destination instanceof DelayNode && cutoff?.parameter === this.gain) {
        gate = this;
        const remaining = cutoff.time - this.context.currentTime;
        require(remaining > 59.75 && remaining <= 59.851, "Incorrect voice cutoff");
      }
      if (destination instanceof AudioWorkletNode) metered = this;
      return connect.call(this, destination, ...args);
    };
    let corrupt = false;
    devices.getUserMedia = async options => {
      const stream = await request(options);
      [track] = stream.getAudioTracks();
      return stream;
    };
    MediaRecorder.prototype.start = function (...args) {
      if (track?.readyState === "live") {
        recorder = this;
        started = performance.now();
        if (corrupt) {
          const receive = this.ondataavailable;
          this.ondataavailable = () => receive({ data: new Blob([Uint8Array.of(0)]) });
        }
        this.addEventListener("dataavailable", event => chunks.push(event.data));
      } else {
        const receive = this.ondataavailable;
        this.ondataavailable = ({ data }) => {
          if (rejectProbe) data = new Blob([Uint8Array.of(0)]);
          probe.push(data);
          receive({ data });
        };
      }
      return start.apply(this, args);
    };
    try {
      if (forceOpus) MediaRecorder.isTypeSupported = type => type.startsWith("audio/webm") && supported.call(MediaRecorder, type);
      require(media.voice_begin() === 1, "Begin export");
      await until(() => media.voice_level() > 0);
      await sleep(700);
      const elapsed = performance.now() - started;
      require(media.voice_finish() === 1 && track.readyState === "ended", "Microphone still live during export");
      if (forceOpus) require(recorder.state === "recording", "Opus stopped before draining");
      const saved = await until(() => media.voice_poll());
      require(saved instanceof Uint8Array && saved.length <= 1000000, "Invalid voice export");
      const raw = new Uint8Array(await new Blob(chunks).arrayBuffer());
      const calibrated = supportsVoiceEdits(new Uint8Array(await new Blob(probe).arrayBuffer()));
      if (!calibrated) {
        require(!gate && (!cutoff || raw[0] === 0x1a), "Unverified encoder used the padded path");
        require(raw.length === saved.length && raw.every((byte, i) => byte === saved[i]), "Native recording changed");
        if (forceOpus) {
          require(!probe.length && cutoff && metered.gain === cutoff.parameter, "No scheduled WebM cutoff");
          const seconds = liveWebMSeconds(saved);
          require(seconds >= 0.7 && seconds <= 1.5 && recorder.state === "inactive", "Invalid WebM duration or recorder state");
          require(media.voice_begin() === 1, "Start WebM cancellation");
          await until(() => media.voice_level() > 0);
          require(media.voice_finish() === 1 && track.readyState === "ended", "WebM microphone stayed open");
          media.voice_cancel();
          await sleep(250);
          require(recorder.state === "inactive" && media.voice_poll() === -1, "Cancelled WebM escaped");
          return { bytes: saved.length, seconds };
        }
        return { nativeBytes: saved.length, probeChunks: probe.length };
      }
      require(!rejectProbe && gate && gate === metered, "Capture and meter do not share the scheduled cutoff");
      require(supportsVoiceEdits(raw), "AAC profile changed after calibration");
      const duration = Math.round(movieSeconds(saved) * 1000);
      require(duration <= 60000 && Math.abs(duration - elapsed - 128) < 100, "Unexpected presentation duration");
      const useful = duration - 128;
      const again = exportVoice(raw, useful);
      require(again.length === saved.length && again.every((byte, i) => byte === saved[i]), "Unexpected packaged export");
      const payload = bytes => {
        const all = [];
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        for (let i = 0; i < bytes.length; ) {
          const size = view.getUint32(i);
          require(size >= 8 && i + size <= bytes.length, "Invalid atom length");
          if (view.getUint32(i + 4) === 0x6d646174) {
            for (const byte of bytes.subarray(i + 8, i + size)) all.push(byte);
          }
          i += size;
        }
        return all;
      };
      const before = payload(raw);
      const after = payload(saved);
      require(before.length && before.length === after.length && after.every((byte, i) => before[i] === byte), "Changed AAC payload");
      const reject = (data, milliseconds) => {
        try {
          exportVoice(data, milliseconds);
        } catch {
          return;
        }
        throw Error("Accepted invalid AAC export");
      };
      for (const n of [0, 7, 36, raw.length - 1]) reject(raw.subarray(0, n), useful);
      for (const ms of [0, -1, NaN, 0.5, 60000, useful + 1000]) reject(raw, ms);
      reject(new Uint8Array(1000001), useful);
      const tags = new TextDecoder("latin1").decode(raw);
      for (const [box, field] of [["mp4a", 16], ["esds", 35], ["tfhd", 4], ["tfdt", 4], ["trun", 4], ["trun", 8], ["trun", 16]]) {
        const pos = tags.indexOf(box);
        require(pos > 0, "Missing test atom " + box);
        const damaged = raw.slice();
        damaged[pos + 4 + field] ^= 128;
        reject(damaged, useful);
      }
      require(media.voice_begin() === 1, "Restart after export");
      await until(() => media.voice_level() > 0);
      require(media.voice_finish() === 1 && track.readyState === "ended", "Stop while saving");
      media.voice_cancel();
      await sleep(600);
      require(media.voice_poll() === -1, "Cancelled export returned late bytes");
      corrupt = true;
      require(media.voice_begin() === 1, "Begin corrupt recording");
      await until(() => media.voice_level() > 0);
      require(media.voice_finish() === 1 && track.readyState === "ended", "Stop corrupt recording");
      require((await until(() => media.voice_poll())) === -1, "Corrupt AAC escaped through a fallback");
      return { bytes: saved.length, duration, payloadBytes: before.length };
    } finally {
      media.voice_cancel();
      if (rejectProbe || forceOpus) media.dispose();
      MediaRecorder.isTypeSupported = supported;
      devices.getUserMedia = request;
      MediaRecorder.prototype.start = start;
      AudioNode.prototype.connect = connect;
      AudioParam.prototype.setValueAtTime = schedule;
    }
  }, { rejectProbe, forceOpus });
}

async function checkEncoderTimeout(page) {
  await page.evaluate(async () => {
    if (!MediaRecorder.isTypeSupported("audio/mp4;codecs=mp4a.40.2")) return;
    const api = LibraryManager.library;
    const devices = navigator.mediaDevices;
    const request = devices.getUserMedia;
    const stop = MediaRecorder.prototype.stop;
    const schedule = window.setTimeout;
    const require = (ok, name) => {
      if (!ok) throw Error(name);
    };
    let track, lateStop, deadline, requests = 0;
    devices.getUserMedia = async () => {
      requests++;
      throw Error("Unexpected microphone request");
    };
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 10000) deadline = () => callback(...args);
      return schedule(callback, delay, ...args);
    };
    MediaRecorder.prototype.stop = function () {
      [track] = this.stream.getAudioTracks();
      lateStop = this.onstop;
      this.onstop = this.onerror = null;
      return stop.call(this);
    };
    try {
      for (const cancel of [true, false]) {
        track = lateStop = deadline = undefined;
        require(api.wink_voice_begin() === 1, "Begin encoder check");
        for (let n = 0; n < 200 && !track; ++n) await new Promise(resolve => schedule(resolve, 10));
        require(track && lateStop && deadline && requests === 0, "Encoder stop not intercepted");
        if (cancel) api.wink_voice_cancel();
        else deadline();
        await new Promise(resolve => schedule(resolve, 0));
        require(track.readyState === "ended", "Encoder check retained its track");
        require(api.wink_voice_level() < 0 && api.wink_voice_poll(1024, 1024) < 0, "Missing encoder stop left voice pending");
        lateStop();
        await new Promise(resolve => schedule(resolve, 10));
        require(requests === 0, "Late encoder stop opened the microphone");
      }
    } finally {
      api.wink_voice_cancel();
      window.setTimeout = schedule;
      devices.getUserMedia = request;
      MediaRecorder.prototype.stop = stop;
    }
  });
}

async function checkVoiceClock(page) {
  return page.evaluate(async () => {
    const { createMedia } = await import("/media.mjs");
    const devices = navigator.mediaDevices;
    const request = devices.getUserMedia.bind(devices);
    const resume = AudioContext.prototype.resume;
    const start = MediaRecorder.prototype.start;
    const cases = [];
    async function until(done, message) {
      for (let i = 0; i < 250; i++) {
        if (done()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw Error(message);
    }
    for (const state of ["suspended", "interrupted"]) {
      for (const stage of ["probe", "permission", "grant", "recording"]) {
        const media = createMedia(document.querySelector("canvas"));
        let context, grant, microphone, probe, recording, requests = 0;
        const listeners = new Set();
        AudioContext.prototype.resume = function () {
          context = this;
          const add = this.addEventListener.bind(this);
          const remove = this.removeEventListener.bind(this);
          this.addEventListener = (name, fn, ...rest) => {
            if (name === "statechange") listeners.add(fn);
            add(name, fn, ...rest);
          };
          this.removeEventListener = (name, fn, ...rest) => {
            if (name === "statechange") listeners.delete(fn);
            remove(name, fn, ...rest);
          };
          return resume.call(this);
        };
        MediaRecorder.prototype.start = function (...args) {
          if (microphone) recording = this;
          else probe = this;
          return start.apply(this, args);
        };
        devices.getUserMedia = async options => {
          requests++;
          const stream = await request(options);
          [microphone] = stream.getAudioTracks();
          if (stage === "permission" || stage === "grant") await new Promise(resolve => (grant = resolve));
          return stream;
        };
        try {
          if (!media.voice_begin()) throw Error("No interruptible voice capture");
          if (stage === "probe") {
            await until(() => probe || requests, "No calibration");
            if (!probe) continue; // An encoder outside the supported profile skips calibration.
          } else if (stage === "recording") await until(() => media.voice_level() > 0, "No recording");
          else await until(() => grant, "No pending permission");

          if (stage === "grant") {
            // The grant can arrive before the queued statechange event.
            Object.defineProperty(context, "state", { configurable: true, value: state });
            grant();
          } else if (state === "suspended") await context.suspend();
          else {
            // Chromium does not expose a system interruption trigger.
            Object.defineProperty(context, "state", { configurable: true, value: state });
            context.dispatchEvent(new Event("statechange"));
          }
          await until(() => media.voice_level() === -1, "Interrupted capture stayed active");
          if (stage === "permission") grant();
          delete context.state;
          if (stage === "probe" && requests) throw Error("Interrupted calibration requested a microphone");
          if (stage !== "recording" && recording) throw Error("A late permission started the recorder");
          if (media.voice_poll() !== -1) throw Error("Interrupted capture returned audio");
          await until(() => context.state === "closed" && !listeners.size, "Clock or listener leak");
          for (const track of [microphone, probe?.stream.getAudioTracks()[0], recording?.stream.getAudioTracks()[0]]) {
            if (track) await until(() => track.readyState === "ended", "Interrupted capture kept a track");
          }
          cases.push(state + "/" + stage);
        } finally {
          grant?.();
          media.dispose();
          AudioContext.prototype.resume = resume;
          MediaRecorder.prototype.start = start;
          devices.getUserMedia = request;
        }
      }
    }
    return cases;
  });
}

async function checkVoiceCutoff(page) {
  return page.evaluate(async () => {
    const { scheduleVoiceCutoff } = await import("/media.mjs");
    const rate = 16000;
    const starts = [0, 0.136, 0.144, 0.448, 0.464, 4.16, 9.856];
    const cutoff = start => Math.round(start * rate) + 957600;
    const context = new OfflineAudioContext(starts.length, cutoff(starts.at(-1)) + 128, rate);
    const signal = context.createConstantSource();
    const mixer = context.createChannelMerger(starts.length);
    mixer.connect(context.destination);
    for (const [channel, start] of starts.entries()) {
      const gate = context.createGain();
      signal.connect(gate).connect(mixer, 0, channel);
      const time = scheduleVoiceCutoff(gate.gain, start);
      if (time !== cutoff(start) / rate) throw Error("Inaccurate audio cutoff");
    }
    signal.start();
    const rendered = await context.startRendering();
    for (const [channel, start] of starts.entries()) {
      const data = rendered.getChannelData(channel);
      const end = cutoff(start);
      if (data[end - 1] !== 1 || data[end] !== 0 || data.at(-1) !== 0) throw Error("Incorrect final sample at " + start);
    }
    return starts;
  });
}
