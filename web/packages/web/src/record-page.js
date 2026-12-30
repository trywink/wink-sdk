// A phone's browser cannot record the screen: it records the page as it changes, its scrolling, the taps, the strokes
// and the microphone.
import { renderBar } from "./bar-view.js";
import { c } from "./config.js";
import { host } from "./dom.js";
import { strokes } from "./draw.js";
import { StreamRecording, recordableType } from "./media-recorder.js";
import { pageCopy } from "./page-copy.js";
import { nearThings } from "./page-files.js";
import { voiceFile } from "./voice-note.js";

const VOICE_TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"];
// Leaves two of the envelope's 32 slots for the timeline and voice.
const MAX_FRAMES = 30;
// How long the page rests, in milliseconds, before a change of it is copied.
const REST = 350;
// How often a scroll is noted, in seconds.
const SCROLL_STEP = 0.08;

export class PageRecording {
  ending = false;

  #frames = [];
  #scroll = [{ t: 0, x: Math.round(scrollX), y: Math.round(scrollY) }];
  #taps = [];
  #near = nearThings();
  #voice = null;
  #voiceReady = null;
  #pendingSnap = null;
  #observer;

  // `at` gives the moment, in seconds, and `recordingOf` describes a recording of a kind. `complete` gets the
  // attachment, or null when its voice was lost.
  constructor({ at, view, recordingOf, started, channel, mic, max, complete }) {
    Object.assign(this, { at, view, recordingOf, started, channel, max, complete });
    // Drawings survive Discard. Their points were already visible at t=0 of this recording, regardless of the previous
    // timeline's clock.
    for (const stroke of strokes) for (const point of stroke) point[2] = 0;
    this.#snap();
    if (mic) this.#recordVoice(mic);
    this.#observer = new MutationObserver(changes => this.#noteChanges(changes));
    this.#observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    addEventListener("scroll", this.#noteScroll, { passive: true });
    document.addEventListener("pointerdown", this.#noteTap, true);
  }

  expired() {
    return this.ending || this.channel !== c.channel() || performance.now() - this.started > this.max;
  }

  async stop() {
    if (this.ending) return;
    this.ending = true;
    renderBar();
    clearTimeout(this.#pendingSnap);
    this.#observer.disconnect();
    // How the page was at the end, unless the tab slept past it or shows another channel by now.
    if (this.channel === c.channel() && performance.now() - this.started <= this.max + 1000) this.#snap();
    removeEventListener("scroll", this.#noteScroll);
    document.removeEventListener("pointerdown", this.#noteTap, true);
    const recording = this.recordingOf("page");
    const ink = inkUntil(recording.duration);
    this.#voice?.stop();
    const voice = await this.#voiceReady;
    if (this.#voice && !voice) {
      this.complete(null);
      return;
    }
    const files = await this.#files(recording.duration, ink, voice);
    this.complete({ kind: "video", view: this.view, recording, dur: recording.duration, files });
  }

  #recordVoice(mic) {
    let complete;
    this.#voiceReady = new Promise(resolve => {
      complete = resolve;
    });
    // Out of the promise: one that cannot start is thrown, and the microphone let go.
    this.#voice = new StreamRecording(mic, { type: recordableType(VOICE_TYPES), span: this.max, slice: 500, complete });
  }

  // Scroll, taps and strokes have their own timeline. A mutation can leave the serialized page unchanged (e.g. a change
  // inside Wink).
  #snap() {
    const html = pageCopy(this.#near);
    const height = document.documentElement.scrollHeight;
    const frames = this.#frames;
    const previous = frames.at(-1);
    if (previous?.html === html && previous.height === height) return;
    // Keep the first view and thin older snapshots as new ones arrive.
    if (frames.length >= MAX_FRAMES) for (let index = MAX_FRAMES - 1; index > 0; index -= 2) frames.splice(index, 1);
    frames.push({ t: this.at(), html, height });
  }

  #noteChanges(changes) {
    if (changes.every(({ target }) => target === host)) return;
    // Not put off by the next change: a page may never rest.
    this.#pendingSnap ||= setTimeout(() => {
      this.#pendingSnap = null;
      if (!this.expired()) this.#snap();
    }, REST);
  }

  #noteScroll = () => {
    if (this.expired()) return;
    const t = this.at();
    const last = this.#scroll.at(-1).t;
    if (t - last < SCROLL_STEP) return;
    this.#scroll.push({ t, x: Math.round(scrollX), y: Math.round(scrollY) });
  };

  #noteTap = event => {
    if (this.expired() || event.composedPath().includes(host)) return;
    this.#taps.push({ t: this.at(), x: Math.round(event.clientX), y: Math.round(event.clientY) });
  };

  // The timeline, each frame, and the voice.
  async #files(duration, ink, voice) {
    const heights = this.#scroll.map(({ y }) => y);
    await this.#near.read(3000, Math.min(...heights), Math.max(...heights) + innerHeight);
    const assets = {};
    const pages = this.#near.fill(
      this.#frames.map(({ html }) => html),
      assets,
    );
    const nameOf = index => "frame-" + String(index + 1).padStart(4, "0") + ".html";
    const files = pages.map((html, index) => [nameOf(index), new Blob([html], { type: "text/html" })]);
    const voiceName = voice ? voiceFile(voice.type) : null;
    const timeline = {
      duration,
      frames: this.#frames.map(({ t, height }, index) => ({ t, file: nameOf(index), height })),
      scroll: this.#scroll,
      taps: this.#taps,
      strokes: ink,
      assets: Object.keys(assets).length ? assets : undefined,
      voice: voiceName ? { file: voiceName } : undefined,
    };
    files.unshift(["timeline.json", new Blob([JSON.stringify(timeline)], { type: "application/json" })]);
    if (voiceName) files.push([voiceName, voice]);
    return files;
  }
}

function inkUntil(duration) {
  const rounded = value => Math.round(value * 10) / 10;
  return strokes
    .map(stroke => stroke.filter(([, , t]) => t == null || t <= duration).map(([x, y, t]) => [rounded(x), rounded(y), t ?? 0]))
    .filter(stroke => stroke.length);
}
