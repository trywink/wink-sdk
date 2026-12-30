// What a recording or a voice note is, and how long it lasts, as the browser reads it.
import { invalidMedia } from "./limits.mjs";
import { isMP4, movieSeconds } from "./mp4-duration.mjs";
import { liveWebMSeconds } from "./webm-duration.mjs";

// Duration probes read the original, which may exceed the packed transport budget. In bytes.
const LARGEST_VIDEO = 40_000_000;
const LARGEST_AUDIO = 15_000_000;
const LARGEST_MP4 = 64 * 1024 * 1024;
const OPENING_TIME = 10_000;

// Gives { mediaType: "audio" or "video", seconds }.
export async function measure(blob) {
  const { isParsed, hasSought, ...info } = await new Probe(blob).run();
  if (isParsed) return info;
  // Inspect the original ISO timeline even when only its WNKT1 packet fits the quota.
  if (blob.size <= LARGEST_MP4) {
    try {
      if (isMP4(new DataView(await blob.slice(0, 8).arrayBuffer()))) {
        const seconds = movieSeconds(new Uint8Array(await blob.arrayBuffer()));
        return seconds ? { ...info, seconds: Math.max(info.seconds, seconds) } : info;
      }
    } catch {
      // Retain the browser's measurement for other layouts.
    }
  }
  if ((hasSought || info.mediaType === "audio") && blob.size <= LARGEST_VIDEO) {
    const seconds = await webMSeconds(blob);
    if (seconds) return { ...info, seconds };
  }
  return info;
}

// Undefined for other layouts, which keep the browser's measured duration.
async function webMSeconds(blob) {
  try {
    return liveWebMSeconds(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    return undefined;
  }
}

// A video element reads both audio-only and video containers. MediaRecorder
// often produces a live WebM without Duration. Seeking past the end makes the
// browser scan the local Blob and publish its actual duration. Never use the
// seek target, a wall clock or a caller's duration as the length of a file.
class Probe {
  #blob;
  #media = document.createElement("video");
  #hasEnded = false;
  #hasSought = false;

  constructor(blob) {
    this.#blob = blob;
  }

  async run() {
    const media = this.#media;
    const url = URL.createObjectURL(this.#blob);
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        const fail = () => reject(invalidMedia());
        timer = setTimeout(fail, OPENING_TIME);
        media.preload = "metadata";
        media.muted = true;
        media.onerror = fail;
        media.onloadedmetadata = () => this.#opened(resolve, fail);
        media.src = url;
      });
    } finally {
      this.#hasEnded = true;
      clearTimeout(timer);
      media.onloadedmetadata = media.ondurationchange = media.onerror = null;
      media.removeAttribute("src");
      media.load();
      URL.revokeObjectURL(url);
    }
  }

  // What the browser says, or null while it does not know how long it is.
  #reading() {
    const { duration, videoWidth, videoHeight } = this.#media;
    if (!Number.isFinite(duration) || duration <= 0) return null;
    return { mediaType: videoWidth && videoHeight ? "video" : "audio", seconds: duration, hasSought: this.#hasSought };
  }

  async #opened(resolve, fail) {
    const media = this.#media;
    const reading = this.#reading();
    if (reading) {
      resolve(reading);
      return;
    }
    // Firefox opens live Opus streams but may never publish a finite
    // duration after a seek. Use the same packet timing as indexed Opus.
    if (!media.videoWidth && !media.videoHeight && this.#blob.size <= LARGEST_AUDIO) {
      const seconds = await webMSeconds(this.#blob);
      if (this.#hasEnded) return;
      if (seconds) {
        resolve({ mediaType: "audio", seconds, isParsed: true });
        return;
      }
    }
    this.#hasSought = true;
    media.ondurationchange = () => {
      const found = this.#reading();
      if (found) resolve(found);
    };
    try {
      media.currentTime = 1e9;
    } catch {
      fail();
    }
  }
}
