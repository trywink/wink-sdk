// What Wink Cloud lets through (docs/PROTOCOL.md#what-a-message-may-measure), and how what goes over it is refused.

// The limits until the first session brings its own.
export const bootstrap = Object.freeze({
  textCharacters: 280,
  textBytes: 5000,
  textWireBytes: 10000,
  video: 8000000,
  screenshot: 5000000,
  audio: 1000000,
  videoSeconds: 45,
  audioSeconds: 60,
});

export function validPolicy(value) {
  if (!value) return false;
  return Object.keys(bootstrap).every(key => {
    const largest = key.endsWith("Seconds") ? 65535 : 2147483647;
    return Number.isSafeInteger(value[key]) && value[key] > 0 && value[key] <= largest;
  });
}

// Both the plan and the media caps count the ciphertext the relay receives,
// including one tag per MiB (also for an empty file).
export const sealedSize = size => size + 16 * Math.max(1, Math.ceil(size / 1048576));

export const invalidMedia = () => ({ status: 400, code: "invalid_media" });
export const tooLarge = () => ({ status: 413, code: "file_too_large" });

// How long a recording or a voice note is, once it is known to fit.
export function milliseconds(seconds, mostSeconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) throw invalidMedia();
  if (seconds > mostSeconds) throw { status: 413, code: "media_too_long" };
  const ms = seconds * 1000;
  const whole = Math.floor(ms);
  return whole / 1000 === seconds ? whole : Math.ceil(ms);
}
