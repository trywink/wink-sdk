// A capture or a recording of the page, shown as it was: its frames, its scroll, and what was drawn on them.
import { cleanPages, setStyles } from "./clean-page.js";
import { Player, add, drawInk } from "./page-player.js";
import { inlineStyles, sheetOf, trusted } from "./page-policy.js";
import { L } from "./text.js";

const MAX_FRAMES = 32;
const MAX_SIDE = 8192;
const MAX_SCROLL = 100_000;
const MAX_CANVAS_SIDE = 2048;

// Shows the page of `files` in `box` until `signal` ends. Gives the name of the voice note that plays with it.
export async function previewPage(box, files, { view, signal, zone }) {
  const byName = new Map(files);
  const timeline = byName.get("timeline.json");
  const data = timeline ? JSON.parse(await timeline.text()) : { frames: [{ t: 0, file: "page.html" }], duration: 0 };
  checkRecording(data);
  // The frame takes the policy of this page. Where that forbids styles in markup they go in as plain text, and are set
  // from here once the frame has loaded: for that it shares this page's address, still with no script of its own.
  const isStrict = !inlineStyles();
  const pages = await cleanPages(data, byName, { isStrict, view, signal });
  if (!pages) return null;
  const paths = await strokePaths(byName.get("strokes.svg"));
  if (signal.aborted) return null;

  const size = { width: sideOf(view?.width, 390), height: sideOf(view?.height, 844) };
  const hasVoiceBelow = !timeline && files.some(([, blob]) => blob.type.startsWith("audio/"));
  const parts = layOut(box, size, { isRecording: !!timeline, isStrict });
  fit(parts, zone || { x: 0, y: 0, ...size }, { margin: marginOf(!!timeline, hasVoiceBelow), signal });

  let player;
  const close = () => {
    player?.close();
    parts.wrap.remove();
  };
  signal.addEventListener("abort", close, { once: true });
  const paint = painter(parts, { data, pages, paths, view, size, isStrict });
  paint(0);
  if (!data.duration) return null;
  const voice = voiceIn(data, byName);
  player = new Player(parts.wrap, { duration: data.duration, voice, paint, signal });
  return voice ? data.voice.file : null;
}

function checkRecording({ frames, duration, strokes = [], taps = [], scroll = [] }) {
  const hasFrames = Array.isArray(frames) && frames.length > 0 && frames.length <= MAX_FRAMES;
  const hasDuration = Number.isFinite(duration) && duration >= 0;
  if (!hasFrames || !hasDuration || ![strokes, taps, scroll].every(Array.isArray)) throw Error("Invalid page recording");
}

async function strokePaths(file) {
  if (!file) return [];
  return Array.from((await file.text()).matchAll(/<path d="([ML0-9. -]+)"/g), match => new Path2D(match[1]));
}

function voiceIn(data, byName) {
  const voice = byName.get(data.voice?.file);
  return voice && /^voice\.(m4a|ogg|webm)$/.test(data.voice.file) ? voice : null;
}

const sideOf = (value, fallback) => (Number.isFinite(value) && value > 0 ? Math.min(MAX_SIDE, Math.ceil(value)) : fallback);

// What is left free above and below, for the buttons, the player and a voice note under it.
function marginOf(isRecording, hasVoiceBelow) {
  if (isRecording) return 180;
  return hasVoiceBelow ? 182 : 120;
}

// Laid out by the screen's own sides, and played from left to right, as any video, whatever the page's direction.
function layOut(box, { width, height }, { isRecording, isStrict }) {
  const wrap = add(box, "div", "direction:ltr;display:grid;justify-items:center;gap:8px;color:white");
  const crop = add(wrap, "div", "overflow:hidden;border-radius:12px;background:white;position:relative");
  if (!isRecording) crop.className = "crop"; // what the fingers enlarge
  const stage = add(crop, "div", `position:absolute;inset:0;transform-origin:top left;width:${width}px;height:${height}px`);
  const iframe = frameIn(stage, width, isStrict, isRecording ? L("Recording") : L("Capture"));
  // Takes the touches: with nothing that does over a frame, iPhone's Safari moves and enlarges the page behind.
  const canvas = add(stage, "canvas", "position:absolute;inset:0;width:100%;height:100%");
  const resolution = Math.min(1, MAX_CANVAS_SIDE / Math.max(width, height));
  canvas.width = Math.ceil(width * resolution);
  canvas.height = Math.ceil(height * resolution);
  const ink = canvas.getContext("2d");
  ink.scale(resolution, resolution);
  return { wrap, crop, stage, iframe, ink };
}

function frameIn(stage, width, isStrict, title) {
  const iframe = add(stage, "iframe", `position:absolute;top:0;left:0;pointer-events:none;border:0;width:${width}px`);
  iframe.setAttribute("sandbox", isStrict ? "allow-same-origin" : "");
  if (isStrict) iframe.onload = () => setStyles(iframe, sheetOf);
  iframe.referrerPolicy = "no-referrer";
  iframe.tabIndex = -1;
  iframe.inert = true;
  iframe.title = title;
  return iframe;
}

// Keeps the region whole in the window.
function fit({ crop, stage }, { x, y, width, height }, { margin, signal }) {
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw Error("Invalid region");
  function resize() {
    const scale = Math.max(0.01, Math.min(1, (innerWidth - 32) / width, (innerHeight - margin) / height));
    crop.style.width = width * scale + "px";
    crop.style.height = height * scale + "px";
    stage.style.transform = `scale(${scale}) translate(${-x}px,${-y}px)`;
  }
  resize();
  window.addEventListener("resize", resize, { signal });
}

// Gives what draws a moment: its frame, where the page was, and the strokes and touches until then.
function painter({ iframe, ink }, { data, pages, paths, view, size, isStrict }) {
  const { frames, duration, scroll = [] } = data;
  const clamp = value => (Number.isFinite(value) ? Math.min(MAX_SCROLL, Math.max(0, value)) : 0);
  // Stopping can append a later viewport at the same timestamp as the final tap.
  const tappedEnd = duration > 0 && data.taps?.at(-1)?.t === duration;
  const tapView = tappedEnd && scroll.at(-2)?.t === duration && scroll.at(-1)?.t === duration ? scroll.at(-2) : null;
  let current = -1;
  return time => {
    const position = Math.min(duration, Math.max(0, time));
    let index = 0;
    while (index + 1 < frames.length && frames[index + 1].t <= position) index++;
    if (current !== index) {
      current = index;
      if (isStrict) iframe.style.visibility = "hidden";
      iframe.srcdoc = trusted(pages[index]);
    }
    const offset = position === duration && tapView ? tapView : scroll.findLast(moment => moment.t <= position) || scroll[0];
    const x = clamp(offset?.x ?? view?.scrollX);
    const y = clamp(offset?.y ?? view?.scrollY);
    iframe.style.height = Math.max(size.height + y, clamp(frames[index].height)) + "px";
    iframe.style.transform = `translate(${-x}px,${-y}px)`;
    drawInk(ink, size, data, paths, position);
    return position;
  };
}
