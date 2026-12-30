// What did not reach the other side goes as soon as it answers again: the sends, the edits, then the withdrawals,
// each not before the time the other side said.
import { c } from "./config.js";
import { editOne } from "./edit.js";
import { handing, line } from "./handing.js";
import { mine, sentList } from "./list.js";
import { render } from "./render.js";
import { paused, readyForReplies } from "./signals.js";
import { withdrawOne } from "./take-back.js";
import { due, hasFiles, resumeReplyPace, sendOne } from "./waiting.js";

// What carries files (true) goes apart from the rest (false): an upload, or one waiting for the computer's presence, holds
// only what comes after it in its own conversation (`outOfTurn`). The parts going, and those to go again after it.
const flushing = new Set();
const flushAgain = new Set();

export async function flushUnsent() {
  await Promise.all([flushPart(false), flushPart(true)]);
}

async function flushPart(withFiles) {
  if (paused(c.channel())) return;
  const waitsForConnection = item => item.queuedDuringCut && !readyForReplies(item.ch);
  const isNext = item => item.unsent && hasFiles(item) === withFiles && due(item) && !waitsForConnection(item);
  const rows = mine();
  if (!withFiles) resumeReplyPace(c.channel(), rows);
  const next = rows.filter(isNext).reverse();
  for (const { id, capacity } of next) if (!capacity) line[withFiles].add(id);
  if (flushing.has(withFiles)) {
    flushAgain.add(withFiles);
    render();
    return;
  }
  flushing.add(withFiles);
  if (line[withFiles].size) render();
  let hasSent = false;
  const noteSent = () => {
    hasSent = true;
  };
  try {
    const isReached = (await flushSends(next, withFiles, noteSent)) && (await flushEdits(withFiles));
    if (isReached && !withFiles) await flushWithdrawals();
  } finally {
    flushing.delete(withFiles);
    line[withFiles].clear();
    if (flushAgain.delete(withFiles)) flushPart(withFiles);
    render();
    if (hasSent) flushPart(!withFiles); // what waited behind these, in their conversations
  }
}

// Each gives whether the other side can still be reached.

async function flushSends(items, withFiles, noteSent) {
  const isStillWaiting = id => sentList().some(row => row.id === id && row.unsent && !row.withdrawn && !row.closed);
  for (const item of items) {
    if (handing.has(item.id) || !isStillWaiting(item.id)) continue;
    const result = await sendOne(item);
    line[withFiles].delete(item.id);
    if (result === "unreachable" || result === "newID") return false;
    if (result !== "held") noteSent();
  }
  return true;
}

async function flushEdits(withFiles) {
  const hasEdit = item => item.changed && (item.changed === "files") === withFiles && !item.unsent && !item.error && due(item);
  for (const item of mine().filter(hasEdit)) if ((await editOne(item, item.changed)) === "unreachable") return false;
  return true;
}

async function flushWithdrawals() {
  const isLeaving = item => item.ch === c.channel() && item.withdrawn && due(item);
  for (const item of sentList().filter(isLeaving)) {
    if (handing.has(item.id)) continue; // it follows the send in hand, once that is answered
    if ((await withdrawOne(item)) === "unreachable") return;
  }
}
