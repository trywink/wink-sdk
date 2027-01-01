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
// Minimum interval between sampled scroll events, in milliseconds.
const SCROLL_STEP = 80;

export class PageRecording {
  ending = false;

  #frames = [];
  #scroll = [{ t: 0, x: Math.round(scrollX), y: Math.round(scrollY) }];
  #nextScrollMs = SCROLL_STEP;
  #pendingScroll = null;
  #taps = [];
  #near = nearThings();
  #voice = null;
  #voiceReady = null;
  #pendingSnap = null;
  #observer;
  #sample;
  #stoppedAt;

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
    this.#stoppedAt = performance.now();
    this.ending = true;
    // Stop the microphone before the final page copy can take it past its deadline.
    this.#voice?.stop();
    renderBar();
    this.#cancelScroll();
    clearTimeout(this.#pendingSnap);
    this.#observer.disconnect();
    const sampledEnd = this.#sample?.end >= this.started + this.max;
    // How the page was at the end, unless the tab slept past it or shows another channel by now.
    if (this.channel === c.channel() && performance.now() - this.started <= this.max + 1000) {
      // The final scroll event may still be queued or inside the sampling interval.
      const last = this.#scroll.at(-1);
      const x = Math.round(scrollX);
      const y = Math.round(scrollY);
      // A slow sample may already have filled the last frame. Do not copy the same page twice at the deadline.
      const filled = this.#frames.at(-1).t === this.max / 1000 || sampledEnd;
      const t = filled ? this.at() : this.#snap();
      // A copy spanning the deadline can leave us looking at a later viewport.
      if (!sampledEnd || performance.now() <= this.started + this.max) {
        if (x !== last.x || y !== last.y) this.#scroll.push({ t, x, y });
      }
    }
    removeEventListener("scroll", this.#noteScroll);
    // Another handler can keep input queued past the deadline even when the sample finished on time.
    if (this.#sample && performance.now() >= this.started + this.max) await new Promise(resolve => setTimeout(resolve, 0));
    document.removeEventListener("pointerdown", this.#noteTap, true);
    const recording = this.recordingOf("page");
    const ink = inkUntil(recording.duration);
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
    // A recorder can stop with usable audio without firing a track's ended event.
    this.#voiceReady.then(() => this.stop());
    // The audio track can end without a recorder stop event. Close the page and start the recorder watchdog.
    for (const track of mic.getAudioTracks()) track.addEventListener("ended", () => this.stop(), { once: true });
  }

  // Scroll, taps and strokes have their own timeline. A mutation can leave the serialized page unchanged (e.g. a change
  // inside Wink).
  #snap(at) {
    const html = pageCopy(this.#near);
    const height = document.documentElement.scrollHeight;
    const t = at ?? this.at();
    const frames = this.#frames;
    const previous = frames.at(-1);
    if (previous?.html === html && previous.height === height) return t;
    // Keep the first view and thin older snapshots as new ones arrive.
    if (frames.length >= MAX_FRAMES) {
      // Thin alternating views first. Keep tap targets across reductions while there is room.
      const remove = new Set();
      for (const start of [MAX_FRAMES - 1, MAX_FRAMES - 2]) {
        for (let i = start; i > 0 && remove.size < MAX_FRAMES / 2; i -= 2) {
          if (!frames[i].tapped) remove.add(frames[i]);
        }
      }
      // If every view was tapped, make just one slot and keep the opening view.
      if (!remove.size) remove.add(frames[1]);
      for (let i = frames.length - 1; i > 0; i--) {
        if (remove.has(frames[i])) frames.splice(i, 1);
      }
    }
    frames.push({ t, html, height });
    return t;
  }

  // Allow for a slow copy spanning three sampling intervals before the encoder closes.
  #nearVoiceDeadline() {
    return this.#voice && this.started + this.max - performance.now() <= 3 * REST + this.#voice.drainTime;
  }

  #noteChanges(changes) {
    if (changes.every(({ target }) => target === host)) return;
    // Not put off by the next change: a page may never rest.
    this.#pendingSnap ||= setTimeout(() => {
      this.#pendingSnap = null;
      if (this.expired()) return;
      if (!this.#nearVoiceDeadline()) return this.#samplePage();
      // Keep one sample before the final view. A tap can take this sample sooner.
      const wait = this.started + this.max - REST - performance.now();
      if (wait > 0) this.#pendingSnap = setTimeout(this.#lastSample, wait);
      else this.#lastSample();
    }, REST);
  }

  #lastSample = () => {
    this.#pendingSnap = null;
    if (this.expired()) return;
    this.#voice.drain();
    this.#samplePage();
  };

  #samplePage(at) {
    const start = performance.now();
    // Capture the viewport before the copy blocks a pending scroll sample.
    if (at == null) this.#appendPosition(this.at());
    this.#snap(at);
    this.#sample = { start, end: performance.now(), frame: this.#frames.at(-1) };
  }

  // A copy and subsequent handlers can keep input queued until after recording stops.
  #queuedTap(stamp) {
    const sample = this.#sample;
    const deadline = this.started + this.max;
    const cutoff = Math.min(this.#stoppedAt ?? deadline, deadline);
    if (!sample || !(stamp >= sample.start && stamp <= cutoff)) return;
    // While still recording, handle events after the copy normally so they can capture a new target.
    if (stamp > sample.end && !this.expired()) return;
    const t = Math.round(stamp - this.started) / 1000;
    // Scroll and taps are separate tracks. The final viewport may already be recorded.
    if (t < this.#taps.at(-1)?.t) return;
    // The closing snapshot may already show a different target.
    const { frame } = sample;
    frame.t = Math.min(frame.t, t);
    return t;
  }

  #appendPosition(t) {
    const last = this.#scroll.at(-1);
    const x = Math.round(scrollX);
    const y = Math.round(scrollY);
    if (x === last.x && y === last.y) return false;
    this.#scroll.push({ t, x, y });
    return true;
  }

  #cancelScroll() {
    clearTimeout(this.#pendingScroll);
    this.#pendingScroll = null;
  }

  #noteScroll = () => {
    if (this.expired()) return;
    const t = this.at();
    // Positions captured at tap time do not postpone the next scroll sample.
    const ms = Math.round(t * 1000);
    if (ms < this.#nextScrollMs) {
      // The last event of a gesture may arrive between samples. Read the viewport when the interval ends.
      this.#pendingScroll ??= setTimeout(() => {
        this.#pendingScroll = null;
        this.#noteScroll();
      }, this.#nextScrollMs - ms);
      return;
    }
    this.#cancelScroll();
    if (this.#appendPosition(t)) this.#nextScrollMs = ms + SCROLL_STEP;
  };

  #noteTap = event => {
    if (this.channel !== c.channel() || event.composedPath().includes(host)) return;
    const queued = this.#queuedTap(event.timeStamp);
    if (queued == null && this.expired()) return;
    const t = queued ?? this.at();
    // A scroll event may still be queued or skipped by the sampler when the user taps.
    if (!this.ending && queued == null) {
      this.#cancelScroll();
      this.#appendPosition(t);
    }
    this.#taps.push({ t, x: Math.round(event.clientX), y: Math.round(event.clientY) });
    if (queued == null && this.#pendingSnap !== null) {
      // The target may disappear before the scheduled copy, even after an earlier tap.
      clearTimeout(this.#pendingSnap);
      this.#pendingSnap = null;
      if (this.#nearVoiceDeadline()) this.#voice.drain();
      this.#samplePage(t);
    }
    const target = queued == null ? this.#frames.at(-1) : this.#sample.frame;
    target.tapped = true;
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
