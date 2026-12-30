// What waits to go: whose turn it is, and what its answer changes.
import { afterSend } from "./card-submit.js";
import { c } from "./config.js";
import { flushUnsent } from "./flush.js";
import { asked, hand, handing, replayLongText, via } from "./handing.js";
import { renew } from "./identity.js";
import { clockOffset, tooOld } from "./ids.js";
import { acknowledge, changeSinceFirst, keepFor, shownOf } from "./kept.js";
import { textLeft } from "./limits.js";
import { atCapacity, keep, noRoom, receiptOf, sentList, setItem } from "./list.js";
import { mediaProblem, refusedAs, tooLong } from "./refusals.js";
import { holdRefusal, mediaRejected, retainRefusal } from "./refused.js";
import { render } from "./render.js";
import { paused, readyForReplies } from "./signals.js";
import { store } from "./store.js";
import { markExpired, reachable, refresh } from "./sync.js";
import { closeWaiting, withdrawOne } from "./take-back.js";
import { activityOf, failedSends, stuck } from "./tasks.js";

// How long the queue waits after the other side says that it has no room.
export const CAPACITY_PAUSE = 30_000;
export const hasFiles = ({ media }) => !!media && media !== "text";
// Whether something said before in the same conversation has still to go: this one waits, so they arrive in order;
// but not for what has no room yet.
export function outOfTurn(item) {
  const rows = sentList().filter(row => row.ch === item.ch); // the newest first
  const root = row => {
    if (row.thread || !row.refersTo) return row.thread || row.id;
    const about = rows.find(({ id }) => id === row.refersTo);
    return about ? root(about) : row.refersTo;
  };
  const isAhead = row => row.unsent && !row.withdrawn && !row.capacity && (row.rateLimited || due(row)) && root(row) === root(item);
  return rows.slice(rows.findIndex(({ id }) => id === item.id) + 1).some(isAhead);
}

// Sends one that waits, as it was first handed. Resolves to what it came to, "held" when it still waits here.
export async function sendOne(item) {
  const { id, ch } = item;
  if (waitsForParent(item) || outOfTurn(item)) return "held";
  // Older than the relay takes: failed, as expired, before it goes; a new id could make a second task.
  if (tooOld(id)) {
    markExpired(item);
    return "gone";
  }
  const kept = await store.get(id);
  // Another tab gave it another id: this row is what was left of it here, from before that was seen.
  if (kept?.moved) {
    keep(sentList().filter(row => row.id !== id));
    return "held";
  }
  if (!kept) {
    setItem(id, { unsent: undefined, error: true });
    return "refused";
  }
  if (atCapacity(kept.manifest, ch)) {
    setItem(id, { capacity: true });
    return "held";
  }
  const isClaimed = navigator.locks ? await navigator.locks.request("wink:queue", () => claim(item)) : claim(item);
  if (!isClaimed) return "held";

  // A send for an id is always the same instruction: as first handed, until it is answered.
  const handed = kept.first || kept;
  const { manifest, files } = handed;
  const isTooLong = textLeft(manifest.text) < 0;
  const result = await hand(id, async () => {
    const transport = await via(ch);
    return isTooLong ? replayLongText(transport, manifest, files, false) : transport.send(manifest, files, item.previousIDs?.at(-1));
  });
  if (isClaimed === "queued") paceNextReply(ch, result);
  return takeAnswer({ item, kept, handed }, result);
}

function waitsForParent({ ch, thread, refersTo }) {
  const parentID = thread || refersTo;
  if (!parentID) return false;
  const parent = sentList().find(row => row.ch === ch && row.id === parentID);
  return !!parent && !!(parent.unsent || parent.resend || parent.withdrawn || parent.closed || mediaRejected(parent));
}

// A discard can win while IndexedDB is reading the attachments. The row is claimed under the same cross-tab lock
// before it is handed off.
function claim({ id, ch }) {
  const find = () => sentList().find(row => row.id === id && row.ch === ch);
  const row = find();
  if (!row?.unsent || row.closed || row.withdrawn || paused(ch) || !due(row) || handing.has(id)) return false;
  const queued = row.queuedDuringCut;
  if (queued && !canDrainReply(ch)) return false;
  setItem(id, { handed: true, capacity: undefined, rateLimited: undefined });
  if (!find()?.handed) return false;
  if (queued) replyPace.set(ch, { sending: true });
  return queued ? "queued" : "ready";
}

// A burst of replies kept during a cut drains one at a time, across both file and text sends.
const replyPace = new Map();
const SEND_INTERVAL = 1000;

// Restore the channel's wait from the outbox when a page reloads during a rate limit.
export function resumeReplyPace(ch, rows) {
  const pace = replyPace.get(ch);
  if (pace?.sending) return;
  let until = 0;
  for (const row of rows) {
    if (row.unsent && row.rateLimited && row.notBefore > until) until = row.notBefore;
  }
  if (until <= Date.now()) return;
  if (until > (pace?.until || 0)) {
    clearTimeout(pace?.timer);
    replyPace.set(ch, { until });
  }
  canDrainReply(ch);
}

function canDrainReply(ch) {
  const pace = replyPace.get(ch);
  if (pace?.sending || !readyForReplies(ch)) return false;
  if (pace?.until > Date.now()) {
    if (!pace.timer) {
      pace.timer = setTimeout(
        () => {
          pace.timer = null;
          if (ch === c.channel() && readyForReplies(ch)) flushUnsent();
        },
        Math.min(pace.until - Date.now(), 2_147_483_647),
      );
    }
    return false;
  }
  clearTimeout(pace?.timer);
  return true;
}

function paceNextReply(ch, result) {
  const retry = result.code === "rate_limited" && result.retryAt ? result.retryAt - clockOffset * 1000 : 0;
  replyPace.set(ch, { until: Math.max(Date.now() + SEND_INTERVAL, retry) });
  if (retry) canDrainReply(ch);
}

// Notes what the answer to a send says, and gives what it came to.
async function takeAnswer({ item, kept, handed }, result) {
  const { id, ch } = item;
  const row = sentList().find(row => row.id === id);
  if (!row) return result.is;
  if (result.reason === "withdrawn") {
    closeWaiting(ch, item.thread || item.refersTo || id, "withdrawn");
    return "refused";
  }
  if (result.cap === "space") noRoom[ch] = Date.now() + CAPACITY_PAUSE;
  else if (result.is === "accepted" && handed.files?.length) delete noRoom[ch];
  if (result.reason === "tooManyOpen") {
    setItem(id, { capacity: true, cap: undefined, notBefore: Date.now() + CAPACITY_PAUSE });
    return "held";
  }
  // Withdrawn while it went: the withdrawal follows it.
  if (row.withdrawn) {
    await withdrawOne(row);
    return result.is;
  }
  // The relay answers and this one does not go: a fault of its own, counted apart from having no connection.
  if (result.is === "unreachable") {
    if (reachable) failedSends.set(id, (failedSends.get(id) || 0) + 1);
    return result.is;
  }
  failedSends.delete(id);

  // Taken: the host already has it, a repeat as sent. What changed since it was handed follows as an edit.
  if (result.is === "accepted" || result.is === "taken") {
    const { manifest, files } = handed;
    const changed = changeSinceFirst(kept);
    const shown = { ...shownOf(item), text: manifest.text };
    await acknowledge(id, kept, result, { manifest, files, revision: kept.revision, changed, row: shown });
    return "accepted";
  }
  if (result.code === "text_too_long") return holdLongText(row, result);
  if (c.sealed(ch)) {
    if (await retainRefusal(id, ch, result, false)) return "refused";
    if (["uncertain", "idTooOld", "badFile"].includes(result.reason)) {
      holdRefusal(row, result);
      return "refused";
    }
  }
  if (result.is === "newID") {
    await renew(row, result.clockOffset);
    return result.is;
  }
  if (result.is === "gone") {
    markExpired(item);
    return result.is;
  }
  await noteRefusal(row, kept, result);
  return result.is;
}

// No POST to replay. Preserve the editable row and any newer revision.
async function holdLongText(row, result) {
  const latest = await store.get(row.id);
  if (!latest) return "held";
  if (receiptOf(row)) {
    await acknowledge(row.id, latest, result);
    return "accepted";
  }
  if (latest.first) await store.put(row.id, { ...latest, first: undefined });
  setItem(row.id, { handed: false });
  if (textLeft(latest.manifest.text) >= 0) flushUnsent();
  return "held";
}

async function noteRefusal({ id, queuedDuringCut }, { manifest, files, went }, result) {
  if (result.retryAt) {
    const rateLimited = queuedDuringCut && result.code === "rate_limited";
    const notBefore = rateLimited ? result.retryAt - clockOffset * 1000 : result.retryAt;
    setItem(id, { notBefore, cap: result.cap, rateLimited });
    return;
  }
  // The other side kept nothing, so what goes next is the instruction as it then stands.
  await keepFor(id, { manifest, files, went }, true);
  setItem(id, {
    unsent: undefined,
    notBefore: undefined,
    error: true,
    localRefusal: result.is === "refused" || undefined,
    refusedAs: refusedAs(result),
    mediaError: mediaProblem(result.code) ? result.code : undefined,
    tooLong: tooLong(result),
  });
}

// Quota limits use the relay clock. Capacity and the outbox's send interval use the local clock.
export const due = ({ notBefore, capacity, rateLimited }) => !(notBefore > Date.now() + (capacity || rateLimited ? 0 : clockOffset * 1000));
// «Send»: one that never reached the other side goes now (unless the other side said not before a time); one
// there already waits for the computer, and a round asks after it. The overlay folds without waiting for the answer:
// by then something else may be open.
export async function sendNow(item) {
  if (activityOf(item) || stuck(item) || paused(item.ch)) return refresh(); // on its way: pressed again, nothing more goes
  asked.add(item.id);
  afterSend();
  try {
    if (item.unsent && due(item)) await sendOne(item);
    await refresh();
  } finally {
    asked.delete(item.id);
    render();
  }
}
