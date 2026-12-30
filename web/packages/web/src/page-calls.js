// Wink.task() and Wink.reply(): what the code of the page sends.
import { Wink } from "./api.js";
import { c } from "./config.js";
import { sentList } from "./list.js";
import { mediaRejected } from "./refused.js";
import { update } from "./render.js";
import { send } from "./send.js";
import { mediaOfNames } from "./threads.js";

// How each kind of picture, video or audio starts.
const MEDIA_START = new RegExp(
  [
    "^(?:\\x89PNG",
    "\\xff\\xd8\\xff",
    "GIF8",
    "RIFF....(?:WEBP|WAVE|AVI )",
    "BM....\\0\\0\\0\\0",
    "II[*+]\\0",
    "MM\\0[*+]",
    "....ftyp",
    "\\x1aE\\xdf\\xa3",
    "OggS",
    "ID3",
    "fLaC",
    "\\xff[\\xe0-\\xff]",
    "FORM....AIF[FC]",
    "#!AMR",
    "caff)",
  ].join("|"),
  "s",
);

const canReply = id => {
  const task = sentList().find(item => item.ch === c.channel() && item.id === id);
  return !!task && !task.thread && !task.closed && !task.withdrawn && !mediaRejected(task);
};

// Sends `options` with the page's files, while it is still paired to the same project. Resolves to the id, or null.
async function sendFromPage(options, files) {
  const channel = c.channel();
  const attachment = files ? await attachmentOf(files) : null;
  if (attachment === false || channel !== c.channel()) return null;
  const sent = await send({ ...options, attachment });
  update();
  return sent && typeof sent === "object" ? sent.id : null;
}

// The page's files as they are sent, null without any, or false when one is not what it can send.
async function attachmentOf(given) {
  const blobs = Array.from(given || []).filter(file => file instanceof Blob);
  // Also check public calls while offline, before saving a local task.
  // Overlay page groups are constructed separately, never from this API.
  for (const blob of blobs) if (!(await isMedia(blob))) return false;
  if (!blobs.length) return null;
  const files = blobs.map((blob, index) => [String(blob.name || "file-" + (index + 1)).replace(/[^0-9A-Za-z._ -]/g, "-"), blob]);
  const kind = mediaOfNames(files.map(([name, blob]) => (blob.type.startsWith("audio/") ? "voice.m4a" : name)));
  return { kind, files };
}

async function isMedia(blob) {
  try {
    const start = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    return MEDIA_START.test(String.fromCharCode(...start));
  } catch {
    return false;
  }
}

export function setUpPageCalls() {
  Wink.task = (text, { files } = {}) => sendFromPage({ text: String(text || "") }, files);
  Wink.reply = async (id, text, { files } = {}) => {
    if (!canReply(id)) throw new Error("Wink.reply: no task " + id);
    return sendFromPage({ text: String(text || ""), kind: "message", thread: id }, files);
  };
}
