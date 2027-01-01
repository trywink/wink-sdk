// What an attachment is, by its name, its type and how it starts.
//
// Wink.task and Wink.reply also accept unnamed Blobs and files without a
// MIME type. Recognise common containers and reject unknown formats.
import { invalidMedia } from "./limits.mjs";

const SVG_NAME = /\.svgz?$/i;
const SVG_START = /^\s*<svg(?:\s|>)/i;
const TIMED_NAME = /\.(?:mp4|mov|m4v|webm|mkv|avi|3gp|wmv|mpg|mpeg|m4a|aac|ogg|ogv|oga|opus|wav|mp3|flac|aiff|amr|caf|wma)$/i;
const TIMED_START = /^(?:\x1aE\xdf\xa3|OggS|ID3|fLaC|RIFF....(?:WAVE|AVI ))/s;
const PICTURE_START = /^(?:\x89PNG|\xff\xd8\xff|GIF8|RIFF....WEBP|BM....\0\0\0\0|II[*+]\0|MM\0[*+])/s;
// The brands of the pictures that travel in the same container as an MP4.
const PICTURE_BRAND = /^(?:avif|avis|heic|heix|hevc|mif1|msf1)/;

// "timed", what lasts, or "screenshot".
export async function kindOf({ contentType, name }, blob) {
  const type = (contentType || blob.type).toLowerCase().split(";")[0].trim();
  const start = await startOf(blob);
  if (type === "image/svg+xml" || SVG_NAME.test(name) || SVG_START.test(start)) throw invalidMedia();
  const hasBrand = start.slice(4, 8) === "ftyp";
  const isPicture = hasBrand && PICTURE_BRAND.test(start.slice(8));
  const isTimedType = /^(?:audio|video)\//.test(type) || type === "application/ogg";
  if (isTimedType || TIMED_NAME.test(name) || TIMED_START.test(start) || (hasBrand && !isPicture)) return "timed";
  if (isPicture || PICTURE_START.test(start)) return "screenshot";
  throw invalidMedia();
}

const HEADER_TIMEOUT_MS = 20_000;

async function startOf(blob) {
  let timer;
  try {
    const header = await Promise.race([
      blob.slice(0, 16).arrayBuffer(),
      new Promise((_, reject) => {
        timer = setTimeout(reject, HEADER_TIMEOUT_MS);
      }),
    ]);
    return String.fromCharCode(...new Uint8Array(header));
  } catch {
    throw invalidMedia();
  } finally {
    clearTimeout(timer);
  }
}
