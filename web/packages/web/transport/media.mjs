// What is declared of each attachment before it is uploaded, and the budgets of docs/PROTOCOL.md.
import { bootstrap, invalidMedia, milliseconds, sealedSize, tooLarge } from "./limits.mjs";
import { measure } from "./measure.mjs";
import { kindOf } from "./media-kind.mjs";
import { pageDuration } from "./page-recording.mjs";

// All attachments of a type share one budget, including the complete
// encrypted instruction once per present category. Recheck resumed uploads.
export function checkBudgets({ attachments }, media, envelopeBytes = 0, limits = bootstrap) {
  if (!attachments?.length && envelopeBytes > limits.textWireBytes) throw { status: 413, code: "too_large" };
  const totals = { audio: 0, video: 0, screenshot: 0 };
  for (const [index, attachment] of (attachments || []).entries()) {
    const type = media?.[index]?.mediaType ?? typeByName(attachment, media?.[index]);
    if (!Object.hasOwn(totals, type)) throw invalidMedia();
    const bytes = attachment.file?.size ?? sealedSize(attachment.size);
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw invalidMedia();
    totals[type] += bytes;
    if (totals[type] + envelopeBytes > limits[type]) throw tooLarge();
  }
}

// An accepted reference may have kept only its recording bit.
function typeByName({ contentType }, declared) {
  if (declared?.recording || /^video\//i.test(contentType)) return "video";
  return /^audio\//i.test(contentType) ? "audio" : "screenshot";
}

// Check every attachment before requesting the first upload. An existing
// reference belongs to an earlier accepted send or edit. It needs no grant.
export async function declarations(manifest, files, maxFileBytes, probe = measure, parts = [], limits = bootstrap) {
  const attachments = manifest.attachments ?? [];
  const groupOf = grouping(manifest);
  const totals = { video: 0, audio: 0, screenshot: 0 };
  const members = new Set();
  const declared = [];
  for (const [index, attachment] of attachments.entries()) {
    if (attachment.file) {
      declared.push(null);
      continue;
    }
    const { name } = attachment;
    const blob = files[index][1];
    const size = parts[index]?.packed ? parts[index].ciphertext.length : sealedSize(blob.size);
    if (size > maxFileBytes) throw tooLarge();
    const group = groupOf(name);
    if (group && members.has(name)) throw invalidMedia();
    if (group) members.add(name);
    const { mediaType, durationMs } = await declare(attachment, blob, { group, size, probe, limits });
    totals[mediaType] += size;
    if (totals[mediaType] > limits[mediaType]) throw tooLarge();
    declared.push({ mediaType, recording: mediaType === "video", ...(durationMs && { durationMs }), ...(group && { grouped: true }) });
  }
  if (manifest.recording?.kind === "page" && attachments.some(({ file }) => !file)) {
    const frames = new Set([...members].filter(isFrame));
    const durationMs = await pageDuration(new Map(files), frames, manifest.recording, limits);
    for (const media of declared) if (media?.grouped && media.mediaType === "video") media.durationMs = durationMs;
  }
  return declared;
}

const isFrame = name => /^frame-\d{4}\.html$/.test(name);

// Gives the type that the files of a recording or a capture of the page have together, or null for any other file.
function grouping({ attachments, recording, view }) {
  const isRecording = recording?.kind === "page";
  const names = new Set((attachments ?? []).map(({ name }) => name));
  const isCapture = view && names.has("page.html") && names.has("strokes.svg");
  return name => {
    if (isRecording && (name === "timeline.json" || isFrame(name))) return "video";
    return isCapture && (name === "page.html" || name === "strokes.svg") ? "screenshot" : null;
  };
}

async function declare(attachment, blob, { group, size, probe, limits }) {
  const kind = group ?? (await kindOf(attachment, blob));
  if (!blob.size) throw invalidMedia();
  if (kind !== "timed") return { mediaType: kind };
  const isAudio = /^audio\//i.test(attachment.contentType);
  if (size > Math.max(limits.video, limits.audio) || (isAudio && size > limits.audio)) throw tooLarge();
  const { mediaType, seconds } = await probed(probe, blob);
  if (mediaType !== "audio" && mediaType !== "video") throw invalidMedia();
  return { mediaType, durationMs: milliseconds(seconds, mediaType === "audio" ? limits.audioSeconds : limits.videoSeconds) };
}

async function probed(probe, blob) {
  try {
    return (await probe(blob)) ?? {};
  } catch {
    throw invalidMedia();
  }
}
