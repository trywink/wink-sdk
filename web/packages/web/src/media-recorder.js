// Records a stream of the browser's, up to a time and a size, and lets go of its microphone and its screen.
import { releaseTracks } from "./share.js";

// Voice travels as the iPhone's does, at 16 kHz and 16 kbit/s. The rate alone is not enough: at 48 kHz WebKit
// ignores it and writes about 190 kbit/s. A browser that cannot resample keeps its own rate, at 64 kbit/s.
const SPEECH_RATE = 16_000;
const SOUND_BITS = 64_000;
const VIDEO_BITS = 900_000;
// How long a recorder has to say that it stopped.
const STOP_TIME = 2000;
// Chrome's WebM/Opus and fragmented MP4 encoders can append a final packet after stop. This is what they get to close
// those containers, showing the saving state until the nominal recording deadline.
const DRAIN_TIME = 150;

// What to let go of with each resampled track.
export const speechTracks = new WeakMap();

// A missing output device can leave the clock frozen even while Chromium reports
// "running". Keep the device clock when it works. A software clock can lag under load.
export async function resumeCapture(context) {
  await context.resume();
  if (!context.setSinkId || context.state !== "running") return;
  // The first render quantum can arrive even without an output device.
  await new Promise(resolve => setTimeout(resolve, 50));
  const start = context.currentTime;
  await new Promise(resolve => setTimeout(resolve, 80));
  if (context.state !== "running" || context.currentTime !== start) return;
  await context.setSinkId({ type: "none" });
  await new Promise(resolve => setTimeout(resolve, 80));
  if (context.currentTime === start) throw Error("No capture clock");
}

// The microphone at the rate of speech, or as it came where that cannot be.
export async function speechOf(mic) {
  const Context = window.AudioContext || window.webkitAudioContext;
  let context;
  try {
    context = new Context({ sampleRate: SPEECH_RATE });
    const output = context.createMediaStreamDestination();
    output.channelCount = 1;
    context.createMediaStreamSource(mic).connect(output);
    // One that never starts would record silence.
    const timeout = new Promise((_, reject) => setTimeout(() => reject(Error("Capture clock timeout")), 500));
    await Promise.race([resumeCapture(context), timeout]);
    const [track] = output.stream.getAudioTracks();
    if (context.state !== "running" || context.sampleRate !== SPEECH_RATE || !track) throw Error("no resampling");
    speechTracks.set(track, () => {
      releaseTracks(mic);
      context.close().catch(() => {});
    });
    const endSpeech = () => {
      if (track.readyState === "ended") return;
      track.stop();
      // stop() is silent. Forward the microphone interruption to listeners on the resampled track.
      track.dispatchEvent(new Event("ended"));
    };
    for (const source of mic.getAudioTracks()) {
      // The microphone may have ended while the capture clock was starting.
      if (source.readyState === "ended") endSpeech();
      else source.addEventListener("ended", endSpeech, { once: true });
    }
    return output.stream;
  } catch {
    context?.close().catch(() => {});
    return mic;
  }
}

// The first of these types that this browser records, or none.
export const recordableType = types => types.find(type => window.MediaRecorder && MediaRecorder.isTypeSupported(type)) || "";

function optionsFor(stream, type) {
  const options = type ? { mimeType: type } : {};
  const sound = stream.getAudioTracks();
  if (sound.length) options.audioBitsPerSecond = sound.every(track => speechTracks.has(track)) ? SPEECH_RATE : SOUND_BITS;
  if (stream.getVideoTracks().length) options.videoBitsPerSecond = VIDEO_BITS;
  return options;
}

export class StreamRecording {
  // What is done as it begins to close, and after it was asked to stop.
  closing;
  afterStop;

  #chunks = [];
  #bytes = 0;
  #endedAt;
  #isDone = false;
  // Whether its time ended it.
  #isAutomatic = false;
  #watchdog;
  #deadline;

  // `span`: how long it can be, in milliseconds. `slice`: how often the browser hands over what it has. `complete` gets
  // the recording and its seconds, or null when there is none.
  constructor(stream, { type, span, slice, maxBytes = Infinity, complete }) {
    Object.assign(this, { stream, type, span, maxBytes, complete });
    this.recorder = new MediaRecorder(stream, optionsFor(stream, type));
    this.recorder.ondataavailable = ({ data }) => this.#take(data);
    this.recorder.onstop = () => this.#finish(false);
    this.recorder.onerror = () => this.#finish(true);
    this.recorder.start(slice);
    this.started = performance.now();
    const canAppend = /\/(?:webm|mp4)(?:;|$)/.test(this.recorder.mimeType || type);
    this.drainTime = canAppend ? Math.min(span / 2, DRAIN_TIME) : 0;
    this.#deadline = setTimeout(() => this.drain(), span - this.drainTime);
  }

  // Release the device now but keep the automatic completion time.
  drain() {
    if (this.ending || this.#isDone) return;
    this.#isAutomatic = true;
    this.#end();
  }

  get ending() {
    return this.#endedAt != null;
  }

  stop() {
    this.#end();
    this.afterStop?.();
  }

  #take(data) {
    if (this.#isDone) return;
    if (data.size) {
      this.#chunks.push(data);
      this.#bytes += data.size;
    }
    // With what the next chunk may bring, and what sealing adds.
    const estimate = this.#bytes + Math.max(data.size, 262144);
    const isFull = estimate + Math.ceil(estimate / 1048576) * 16 >= this.maxBytes;
    if (performance.now() - this.started >= this.span || isFull) this.#end();
  }

  #end() {
    if (this.#isDone || this.ending) return;
    this.#endedAt = performance.now();
    clearTimeout(this.#deadline);
    this.closing?.();
    // Missing onstop must never leave the microphone or screen live.
    this.#watchdog = setTimeout(() => this.#finish(true), STOP_TIME);
    try {
      if (this.recorder.state !== "inactive") this.recorder.stop();
    } catch {
      this.#finish(true);
    } finally {
      releaseTracks(this.stream);
    }
  }

  #finish(hasFailed) {
    if (this.#isDone) return;
    this.#isDone = true;
    clearTimeout(this.#watchdog);
    clearTimeout(this.#deadline);
    releaseTracks(this.stream);
    const elapsed = (this.#endedAt ?? performance.now()) - this.started;
    // A tab may resume after its deadline. Never relabel that recording or drop a partial chunk: a timeslice can split a
    // WebM block or MP4 GOP.
    if (hasFailed || elapsed > this.span || !this.#chunks.length) {
      this.complete(null);
      return;
    }
    const video = this.stream.getVideoTracks().length > 0;
    const fallback = video ? "video/webm" : "audio/webm";
    const [type] = (this.recorder.mimeType || this.type || fallback).split(";");
    const blob = new Blob(this.#chunks, { type });
    // Automatic screen recordings include the encoder drain in the timeline. Uploads measure the file independently.
    const duration = video && this.#isAutomatic ? this.span : elapsed;
    const deliver = () => this.complete(blob, Math.max(1, Math.round(duration)) / 1000);
    const left = this.started + this.span - performance.now();
    if (this.#isAutomatic && left > 0) setTimeout(deliver, Math.ceil(left));
    else deliver();
  }
}
