// The id of each one sent: a free one, and another when the other side does not take it.
import { c } from "./config.js";
import { flushUnsent } from "./flush.js";
import { handing, via } from "./handing.js";
import { newID, setClockOffset } from "./ids.js";
import { inTurn } from "./kept.js";
import { keep, mine, receiptOf, sentList, setItem } from "./list.js";
import { holdRefusal } from "./refused.js";
import { render } from "./render.js";
import { copyRetryFiles, retryFilesAvailable, whileRetrying } from "./retry.js";
import { store } from "./store.js";
import { moveTaskDraft } from "./talk.js";

// Keeps `value` under the id, or the next one that is free, and gives it.
export async function reserve(id, value) {
  const prefix = id.slice(0, -4);
  const suffix = parseInt(id.slice(-4), 16);
  const used = new Set(sentList().map(item => item.id));
  for (let step = 0; step < 65536; step++) {
    const candidate = prefix + ((suffix + step) & 65535).toString(16).padStart(4, "0");
    if (used.has(candidate)) continue;
    value.manifest.id = candidate;
    try {
      await store.reserve(candidate, value);
      return candidate;
    } catch (error) {
      if (error?.name !== "ConstraintError") throw error;
    }
  }
  throw new Error("No free instruction id");
}

const findRow = ({ id, ch }) => sentList().find(row => row.id === id && row.ch === ch);

// Another id for one the other side did not take under its own; `isGoing`: it is sent again right away, from here.
export function renew(item, offset, isGoing = false) {
  const run = async () => {
    const row = findRow(item);
    const id = row && (await inTurn(row.id, () => reidentify(row, offset)));
    if (id && isGoing) {
      handing.add(id);
      setItem(id, { handed: true });
    }
    return id;
  };
  return navigator.locks ? navigator.locks.request("wink:queue", run) : run();
}

// With «wink:queue» held, and its turn. Two tabs can be told at once that the same one needs another id, and the second
// may not see yet what the first wrote in localStorage. IndexedDB is the same for both: there the old id says that it
// moved.
async function reidentify(item, offset, request) {
  if (offset != null) setClockOffset(offset);
  const kept = await store.get(item.id);
  if (!kept || kept.moved) return undefined;
  const wantedID = newID();
  const files = retryFilesAvailable(item, kept, true) ? await copyRetryFiles(kept) : null;
  if (!files) {
    if (!item.resend) holdRefusal(item, { reason: "badFile", clockOffset: offset });
    return undefined;
  }
  if (!canStillMove(item) || (request && !request.canStart())) return undefined;
  const value = { ...kept, manifest: manifestUnder(wantedID, item, kept.manifest), files, first: undefined };
  const id = c.sealed(item.ch) ? await reserve(wantedID, value) : wantedID;
  if (!c.sealed(item.ch)) await store.put(id, value);

  const childChanges = await moveChildren(item, id);
  const change = { id, handed: undefined, previousIDs: [...(item.previousIDs || []), item.id] };
  if (item.resend)
    Object.assign(change, {
      resend: undefined,
      resendOffset: undefined,
      refusedAt: undefined,
      error: undefined,
      unsent: true,
      at: Date.now(),
    });
  keep(sentList().map(row => (row.ch === item.ch ? Object.assign(row, row.id === item.id ? change : childChanges.get(row.id)) : row)));
  const replacement = findRow({ id, ch: item.ch });
  if (!replacement) return undefined;
  if (!item.thread) moveTaskDraft(item, replacement, request?.origin);
  if (item.resend) releaseJourney(item);
  await store.put(item.id, { moved: id }); // its files went with the new one; prune() takes this out
  return id;
}

function manifestUnder(id, { resend }, manifest) {
  const moved = { ...manifest, id };
  if (!resend) return moved;
  moved.createdAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  if (moved.attachments) moved.attachments = moved.attachments.map(({ file, ...attachment }) => attachment);
  return moved;
}

function canStillMove(item) {
  const row = findRow(item);
  if (!row || row.withdrawn || row.closed || receiptOf(row)) return false;
  return row.resend === item.resend && !!(item.resend || row.unsent);
}

// What waits to go after it names its new id. Gives what changes in each row.
async function moveChildren({ id: oldID, ch }, id) {
  const changes = new Map();
  const isChild = row => row.ch === ch && row.unsent && !row.handed && (row.thread === oldID || row.refersTo === oldID);
  for (const child of sentList().filter(isChild)) {
    const kept = await store.get(child.id);
    if (!kept) continue;
    const field = child.thread === oldID ? "thread" : "refersTo";
    kept.manifest[field] = id;
    await store.put(child.id, kept);
    changes.set(child.id, { [field]: id });
  }
  return changes;
}

async function releaseJourney({ id, ch }) {
  try {
    const transport = await via(ch);
    await transport.release?.(id);
  } catch {
    // It only cleans up what this browser kept of it.
  }
}

// «Resend»: one refused for its id or its file goes again under another.
export function resend(item, request) {
  return whileRetrying(item, async () => {
    const { id, ch } = item;
    const isMoved = await navigator.locks.request("wink:queue", async () => {
      const kept = await store.get(id);
      const row = mine().find(row => row.id === id && row.ch === ch);
      if (!row?.resend || row.closed || receiptOf(row) || kept?.went || !retryFilesAvailable(row, kept) || !kept) return undefined;
      return inTurn(row.id, () => reidentify(row, row.resendOffset, request));
    });
    if (!isMoved) return;
    render();
    flushUnsent();
  });
}
