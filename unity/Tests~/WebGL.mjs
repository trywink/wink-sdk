// Exercise the actual Emscripten library without a browser, a relay or a microphone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const heap = new Uint8Array(32768);
const bridge = {};
const scope = {
  LibraryManager: { library: bridge },
  autoAddDeps: (_, name) => assert.equal(name, "$WinkBridge"),
  mergeInto: Object.assign,
  HEAPU8: heap,
  HEAP32: new Int32Array(heap.buffer),
  Uint8Array,
  UTF8ToString(ptr) {
    return Buffer.from(heap.subarray(ptr, heap.indexOf(0, ptr))).toString("utf8");
  },
  lengthBytesUTF8: text => Buffer.byteLength(text),
  stringToUTF8(text, ptr, capacity) {
    const bytes = Buffer.from(text + "\0");
    assert.ok(bytes.length <= capacity);
    heap.set(bytes, ptr);
  },
};
runInNewContext(read("../Plugins/WebGL/WinkUnityBridge.jslib"), scope);
scope.WinkBridge = bridge.$WinkBridge;
assert.equal(bridge.wink_sync_drawings(), 0);
let persisted = false;
scope.FS = { syncfs(populate, done) { persisted = !populate; done(null); } };
assert.equal(bridge.wink_sync_drawings(), 1);
assert.equal(persisted, true);
let finish;
scope.FS.syncfs = (_, done) => { finish = done; };
assert.equal(bridge.wink_sync_drawings(), 2);
const pending = finish;
assert.equal(bridge.wink_sync_drawings(), 2);
assert.equal(pending, finish);
finish(new Error("quota"));
assert.equal(bridge.wink_sync_drawings(), 0);
assert.equal(bridge.wink_sync_drawings(), 2);
finish(null);
assert.equal(bridge.wink_sync_drawings(), 1);
const imports = ["NativeClient", "GameRecording", "VoiceRecording", "AttachmentViewer"]
  .flatMap(file => [...read("../Runtime/" + file + ".cs").matchAll(/extern (?:int|void) (wink_\w+)\(/g)])
  .map(match => match[1]);
assert.deepEqual(Object.keys(bridge).filter(key => key.startsWith("wink_")).sort(), imports.sort());

assert.equal(bridge.wink_display_axis(), 0);
scope.screen = { orientation: { type: "portrait-primary" } };
scope.window = { innerWidth: 1200, innerHeight: 400 };
assert.equal(bridge.wink_display_axis(), 1);
scope.screen.orientation.type = "portrait-secondary";
assert.equal(bridge.wink_display_axis(), 1);
scope.screen.orientation.type = "landscape-primary";
assert.equal(bridge.wink_display_axis(), 2);
scope.screen.orientation.type = "landscape-secondary";
assert.equal(bridge.wink_display_axis(), 2);
delete scope.screen.orientation;
assert.equal(bridge.wink_display_axis(), 0);
scope.window.orientation = -90;
assert.equal(bridge.wink_display_axis(), 2);
scope.window.orientation = 0;
assert.equal(bridge.wink_display_axis(), 1);
delete scope.window;
delete scope.screen;
assert.equal(bridge.wink_canvas_scale(), 0);
for (const scale of [1, 2, 3]) {
  scope.Module = { canvas: {
    width: 320 * scale, height: 568 * scale,
    getBoundingClientRect: () => ({ width: 320, height: 568 }),
  } };
  assert.equal(bridge.wink_canvas_scale(), scale);
}
scope.Module.canvas.width--;
assert.equal(bridge.wink_canvas_scale(), 3);
scope.Module.canvas.height = 1136;
assert.equal(bridge.wink_canvas_scale(), 0);
scope.Module.canvas.getBoundingClientRect = () => ({ width: 0, height: 0 });
assert.equal(bridge.wink_canvas_scale(), 0);
delete scope.Module;

assert.equal(bridge.wink_client_open(0, 0), 0);
assert.equal(bridge.wink_client_poll(64, 32), -1);
assert.equal(bridge.wink_video_available(), 0);
assert.equal(bridge.wink_voice_next_level(), -1);
assert.equal(bridge.wink_client_glyph(8, 48, 64, 128), 0);

const note = "Reply · 🟢";
scope.stringToUTF8(note, 8, 40);
const item = { type: "entry", text: note.repeat(512) };
const events = [item, { type: "pair" }];
const image = Uint8Array.of(9, 8, 7);
let images = 0;
let payload;
scope.WinkUnityClient = {
  poll: () => events.shift() ?? null,
  image: () => (++images === 1 ? image : null),
  send(text, file) { assert.equal(text, note); assert.equal(file, null); return 1; },
  capture_voice(...args) { payload = args; return 1; },
  alias(name, revision) { return +(name === note && revision === 4294967297); },
  pair() { throw new Error("test"); },
};
assert.equal(bridge.wink_client_send(8, 0, 0), 1);
assert.equal(bridge.wink_client_alias(8, 1, 1), 1);
assert.equal(bridge.wink_client_alias(8, 4294967297n), 1);
assert.equal(bridge.wink_client_alias(8, 9007199254740992n), 0);
assert.equal(bridge.wink_client_pair(8, 8), 0);
const required = Buffer.byteLength(JSON.stringify(item)) + 1;
heap.fill(17, 64);
assert.equal(bridge.wink_client_poll(64, 4096), -required);
assert.equal(heap[64], 17);
assert.equal(bridge.wink_client_poll(64, required), required);
assert.deepEqual(JSON.parse(scope.UTF8ToString(64)), item);
assert.equal(heap[64 + required], 17);
assert.equal(bridge.wink_client_image(0, 0), -3);
assert.equal(bridge.wink_client_image(64, 2), -3);
assert.equal(bridge.wink_client_image(64, 3), 3);
assert.equal(images, 1);
assert.deepEqual(heap.slice(64, 67), image);
heap.set([4, 5], 80);
assert.equal(bridge.wink_client_capture_voice(8, 64, 3, 2, 80, 2), 1);
heap.fill(0, 64);
assert.deepEqual(payload, [note, image, 2, Uint8Array.of(4, 5)]);
assert.ok(bridge.wink_client_poll(64, 1) < 0);
bridge.wink_client_close();
assert.equal(bridge.wink_client_poll(64, 100), 0);

const levels = [50, 885, 0, -2];
scope.WinkUnityMedia = {
  voice_next_level: () => levels.shift(),
  voice_poll: () => -1,
  video_poll: () => image,
  video_frame(bytes, elapsed) { payload = [bytes, elapsed]; return 1; },
};
for (const value of [50, 885, 0, -2]) assert.equal(bridge.wink_voice_next_level(), value);
assert.equal(bridge.wink_voice_poll(64, 3), -1);
assert.equal(bridge.wink_video_poll(64, 3), 3);
assert.equal(bridge.wink_video_frame(64, 3, 500), 1);
heap.fill(0, 64);
assert.deepEqual(payload, [image, 500]);
assert.equal(bridge.wink_preview_status(64, 68, 72, 76), -1);
assert.equal(bridge.wink_preview_control(1, 0), 0);
assert.equal(bridge.wink_preview_frame(1, 32, 16), -1);
const decoder = {
  currentTime: 1.25, duration: 7.5, readyState: 2, paused: true, videoWidth: 32, videoHeight: 16,
  play() { this.paused = false; return Promise.resolve(); },
  pause() { this.paused = true; },
};
scope.WinkUnityMedia.preview_element = () => decoder;
assert.equal(bridge.wink_preview_status(64, 68, 72, 76), 0);
assert.deepEqual([...scope.HEAP32.slice(16, 20)], [1250, 7500, 32, 16]);
assert.equal(bridge.wink_preview_control(1, 0), 1);
assert.equal(bridge.wink_preview_status(64, 68, 72, 76), 1);
assert.equal(bridge.wink_preview_control(0, 0), 1);
assert.ok(decoder.paused);
assert.equal(bridge.wink_preview_control(2, 9000), 1);
assert.equal(decoder.currentTime, 7.5);
decoder.ended = true;
assert.equal(bridge.wink_preview_control(1, 0), 1);
assert.equal(decoder.currentTime, 0);
let bound = "previous", flip = false, uploads = 0;
scope.GL = { textures: [null, "unity"] };
scope.GLctx = {
  TEXTURE_BINDING_2D: 1, UNPACK_FLIP_Y_WEBGL: 2,
  isContextLost: () => false,
  getParameter: key => key === 1 ? bound : flip,
  bindTexture(_, value) { bound = value; },
  pixelStorei(_, value) { flip = value; },
  texSubImage2D(...args) {
    assert.equal(bound, "unity");
    assert.equal(flip, true);
    assert.equal(args.at(-1), decoder);
    ++uploads;
  },
};
assert.equal(bridge.wink_preview_frame(1, 16, 32), 0);
decoder.seeking = true;
assert.equal(bridge.wink_preview_frame(1, 32, 16), 0);
decoder.seeking = false;
assert.equal(bridge.wink_preview_frame(1, 32, 16), 1);
assert.equal(uploads, 1);
assert.equal(bound, "previous");
assert.equal(flip, false);
scope.GLctx.texSubImage2D = () => { throw Error("failed"); };
assert.equal(bridge.wink_preview_frame(1, 32, 16), -1);
assert.equal(bound, "previous");
assert.equal(flip, false);
decoder.error = {};
assert.equal(bridge.wink_preview_status(64, 68, 72, 76), -1);
console.log("PASS Unity WebGL bridge", imports.length, "imports");
