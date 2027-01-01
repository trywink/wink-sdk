// What a recording or a voice note is, and how long it lasts, as the browser reads it.
import { invalidMedia } from "./limits.mjs";
import { mayBeMP4, movieSeconds } from "./mp4-duration.mjs";
import { liveWebMSeconds } from "./webm-duration.mjs";

// Duration probes read the original, which may exceed the packed transport budget. In bytes.
const LARGEST_VIDEO = 40_000_000;
const LARGEST_AUDIO = 15_000_000;
const LARGEST_MP4 = 64 * 1024 * 1024;
const OPENING_TIME = 10_000;

// Gives { mediaType: "audio" or "video", seconds }.
export async function measure(blob) {
  const probe = new Probe(blob);
  const { isParsed, hasSought, ...info } = await probe.run();
  if (isParsed) return info;
  let timer;
  try {
    return await Promise.race([
      inspect(blob, probe, info, hasSought),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(invalidMedia()), 2 * OPENING_TIME);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function inspect(blob, probe, info, hasSought) {
  // Inspect the original ISO timeline even when only its WNKT1 packet fits the quota.
  let isWebM = false;
  if (blob.size <= LARGEST_MP4) {
    let header;
    try {
      header = new DataView(await blob.slice(0, 8).arrayBuffer());
    } catch {
      throw invalidMedia();
    }
    isWebM = header.byteLength >= 4 && header.getUint32(0) === 0x1a45dfa3;
    if (mayBeMP4(header)) {
      let bytes;
      try {
        bytes = await blob.arrayBuffer();
      } catch {
        throw invalidMedia();
      }
      try {
        const seconds = movieSeconds(new Uint8Array(bytes), info);
        return seconds ? { ...info, seconds } : info;
      } catch (error) {
        if (error?.truncatedBox) throw invalidMedia();
        // Retain the browser's measurement for other layouts.
      }
    }
  }
  const needsTiming = hasSought || info.mediaType === "audio";
  if ((isWebM || needsTiming) && blob.size <= LARGEST_VIDEO) {
    const seconds = await probe.timing(isWebM && info.mediaType === "video");
    if (seconds && (needsTiming || seconds > info.seconds)) return { ...info, seconds };
  }
  return info;
}

// Undefined for other layouts, which keep the browser's measured duration.
async function webMSeconds(blob) {
  const bytes = await blob.arrayBuffer();
  try {
    return liveWebMSeconds(new Uint8Array(bytes));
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
  #timing;
  #fallback;
  #hasSought = false;

  async timing(requireRead = false) {
    // Cache the read outcome. Only inspection knows if the read is required.
    this.#timing ??= webMSeconds(this.#blob);
    try {
      return await this.#timing;
    } catch {
      if (requireRead) throw invalidMedia();
      return undefined;
    }
  }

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
        timer = setTimeout(() => {
          if (!this.#fallback) return fail();
          // Allow one more opening interval for the last frame duration.
          timer = setTimeout(fail, OPENING_TIME);
        }, OPENING_TIME);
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
    media.ondurationchange = () => {
      const found = this.#reading();
      if (!found) return;
      // A duration event can report the start of the last frame.
      if (this.#timing && !this.#hasSought) this.#fallback = found;
      else resolve(found);
    };
    // A live WebM may never fire durationchange after a seek.
    const video = media.videoWidth && media.videoHeight;
    if (this.#blob.size <= (video ? LARGEST_VIDEO : LARGEST_AUDIO)) {
      const seconds = await this.timing();
      if (this.#hasEnded) return;
      if (seconds) {
        const duration = video ? Math.max(seconds, this.#fallback?.seconds ?? 0) : seconds;
        resolve({ mediaType: video ? "video" : "audio", seconds: duration, isParsed: true });
        return;
      }
    }
    const updated = this.#reading() ?? this.#fallback;
    if (updated) {
      resolve(updated);
      return;
    }
    this.#hasSought = true;
    try {
      media.currentTime = 1e9;
    } catch {
      fail();
    }
  }
}
