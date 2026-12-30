// «Retry»: a new instruction with the same text and files, saying which one it repeats (retryOf).
import { afterSend } from "./card-submit.js";
import { c } from "./config.js";
import { handing } from "./handing.js";
import { attachmentOf } from "./kept.js";
import { textLeft } from "./limits.js";
import { mine, receiptOf, sentList, setItem } from "./list.js";
import { showNotice } from "./notice.js";
import { talkVoice } from "./panels.js";
import { mediaRejected } from "./refused.js";
import { render } from "./render.js";
import { send } from "./send.js";
import { unavailable } from "./signals.js";
import { store } from "./store.js";
import { refresh } from "./sync.js";
import { moveTaskDraft, replying, sayingTo } from "./talk.js";
import { redrawTalk, renderSay } from "./talk-view.js";
import { L } from "./text.js";

export const activeRetries = new Set();
export const retryKey = ({ ch, id }) => "wink:retry:" + ch + ":" + id;

export const retrying = task => !!task && activeRetries.has(retryKey(task));

// A reply consumes the draft under its original ID. Keep that ID stable until it finishes,
// and keep the composer editable while a replacement ID is pending.
export async function whileRetrying(item, run) {
  const key = retryKey(item);
  if (activeRetries.has(key) || sayingTo(item)) return;
  activeRetries.add(key);
  try {
    if (replying && retryKey(replying) === key) renderSay();
    return await run(key);
  } finally {
    activeRetries.delete(key);
    if (!item.thread && !item.resend)
      render(); // expose the committed retry, or restore the original controls
    else if (replying && retryKey(replying) === key) renderSay();
  }
}

// A retry gets a new ID. Serialize that decision across tabs, independently
// of the queue lock used by send() to persist its new draft.
export function retry(item, request) {
  return whileRetrying(item, async key => {
    const run = async () => {
      const row = retryableRow(item);
      if (row) await retryOnce(row, request);
    };
    if (navigator.locks) await navigator.locks.request(key, { ifAvailable: true }, lock => lock && run());
    else await run();
  });
}

// The row as it is now, unless something else was decided about it.
function retryableRow({ ch, id }) {
  const rows = mine().filter(row => row.ch === ch);
  const row = rows.find(row => row.id === id);
  if (!row) return null;
  const isDecided = row.retried || row.withdrawn || row.closed || row.resend || mediaRejected(row);
  return isDecided || rows.some(other => other.retryOf === id) ? null : row;
}

// A reply can only be repeated in the accepted thread it belongs to.
// A timeout, an unanswered handoff or a stale receipt is not a failure.
export function retryableReply(item, rows = sentList()) {
  if (!item || item.ch !== c.channel() || item.kind !== "message" || !item.thread || item.outside) return false;
  const isDecided = item.retried || item.changed || item.withdrawn || item.closed || item.resend;
  const isGoing = item.unsent || item.editFailed || handing.has(item.id);
  const hasFailed = receiptOf(item)?.state === "failed";
  if (isDecided || isGoing || !hasFailed || textLeft(item.text) < 0) return false;
  if (rows.some(row => row.ch === item.ch && row.retryOf === item.id)) return false;
  return isAccepted(rows.find(row => row.id === item.thread && row.ch === item.ch));
}

function isAccepted(task) {
  if (!task || task.thread || task.retried || task.withdrawn || task.closed || task.resend || task.unsent || task.error) return false;
  return !!(task.outside || task.handed || receiptOf(task));
}

export function matchingReply(item, kept) {
  const manifest = kept?.manifest;
  const isSame = field => (manifest[field] ?? null) === (item[field] ?? null);
  if (manifest?.id !== item.id || manifest.kind !== "message") return false;
  return manifest.thread === item.thread && manifest.text === item.text && isSame("answers") && isSame("option");
}

async function retryOnce(item, request) {
  const kept = await store.get(item.id);
  if (!retryFilesAvailable(item, kept) || (item.thread && !matchingReply(item, kept))) {
    if (item.thread) redrawTalk();
    return;
  }
  const files = await copyRetryFiles(kept);
  if (!files || (request && (!request.canStart() || !retryableRow(item)))) return;
  const row = item.thread ? replyToRepeat(item) : item;
  if (!row) return;
  const { id, ch, text, kind, refersTo, inReplyTo, thread, answers, option } = row;
  if (!thread && !request && !replying) afterSend(); // without waiting for the answer: by then something else may be open
  const sent = await send({
    channel: ch,
    text,
    attachment: files.length ? attachmentOf(row, kept?.manifest || {}, files) : null,
    kind: kind || null,
    refersTo: refersTo || null,
    retryOf: id,
    inReplyTo: inReplyTo || null,
    thread,
    answers,
    option,
  });
  if (sent) {
    setItem(id, { retried: true });
    if (!thread) moveTaskDraft(row, sent, request?.origin);
    store.del(id);
  }
  // Refused: the row stays, to retry.
  refresh();
}

// The reply as it is now, while its conversation is still the one open and can take it.
function replyToRepeat({ ch, id, thread }) {
  const rows = sentList();
  const row = rows.find(row => row.ch === ch && row.id === id);
  const isInFront = replying?.ch === ch && replying.id === thread && row?.thread === thread;
  if (!isInFront || unavailable(ch) || talkVoice() || sayingTo(replying)) return null;
  return retryableReply(row, rows) ? row : null;
}

// A user-initiated retry creates a new instruction. Accepted attachments
// above KEEP can already be gone, and outside files live only on the host.
// Never reconstruct a partial send. An uncertain replay uses its own journal.
export function retryFilesAvailable(row, kept, isQuiet = false) {
  const expected = kept?.manifest?.attachments || [];
  const files = kept?.files || [];
  const hasFile = !!row.media && row.media !== "text";
  const count = row.fileCount ?? (expected.length || (hasFile ? 1 : 0));
  const isThere = ({ name, size }, index) => {
    const [keptName, blob] = files[index] || [];
    return keptName === name && blob instanceof Blob && blob.size === size;
  };
  const isKnown = row.fileCount != null || !!kept?.manifest;
  if (isKnown && count === expected.length && files.length === count && expected.every(isThere)) return true;
  if (!isQuiet) showNotice(L("Attachments are missing on this device. Nothing was resent."));
  return false;
}

// A File read from IndexedDB can share its backing file with the old
// row in WebKit. Deleting that row can invalidate the replacement even
// after its transaction commits. Copy before reserving a different ID.
export async function copyRetryFiles(kept) {
  try {
    const files = [];
    for (const [name, blob] of kept?.files || []) files.push([name, await copyOf(blob)]);
    return files;
  } catch {
    showNotice(L("Wink could not read this attachment. Try another file."));
    return null;
  }
}

async function copyOf(blob) {
  const bytes = await blob.arrayBuffer();
  if (bytes.byteLength !== blob.size) throw new Error("Incomplete attachment");
  const { type, name, lastModified } = blob;
  return blob instanceof File ? new File([bytes], name, { type, lastModified }) : new Blob([bytes], { type });
}
