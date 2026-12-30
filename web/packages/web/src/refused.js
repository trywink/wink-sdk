// What the other side refused, and what a late receipt says of it.
import { flushUnsent } from "./flush.js";
import { acknowledge } from "./kept.js";
import { receiptOf, sentList, setItem } from "./list.js";
import { isRefusedForGood, mediaProblem } from "./refusals.js";
import { store } from "./store.js";

// What a refusal leaves in a row, for good or until it is sent again.
const REFUSAL = {
  error: undefined,
  mediaError: undefined,
  tooLong: undefined,
  refusedAs: undefined,
  closed: undefined,
  closedAt: undefined,
  resend: undefined,
  refusedAt: undefined,
  resendOffset: undefined,
  unsent: undefined,
  capacity: undefined,
  notBefore: undefined,
  cap: undefined,
};

// A definitive local media rejection is never withdrawn remotely. Its replies have to stay accessible, including when a
// receipt arrives late.
export function mediaRejected(item) {
  if (!item?.error || !item.mediaError) return false;
  return !item.editFailed && !item.closed && !item.resend && !item.withdrawn && !receiptOf(item);
}

// A definitive refusal answers the original POST only. Keep the current
// stored revision untouched, including its original for a late receipt.
export async function retainRefusal(id, ch, result, isFresh) {
  if (!isRefusedForGood(result)) return false;
  if (receiptOf({ id, ch })) {
    const latest = await store.get(id);
    if (latest) await acknowledge(id, latest, {});
    confirmDelivery(id);
    flushUnsent();
    return true;
  }
  if (!mediaProblem(result.code) || ["uncertain", "idTooOld", "badFile"].includes(result.reason)) return false;
  if (isFresh && !(await isNeeded(id, ch))) return false;
  setItem(id, { unsent: undefined, notBefore: undefined, error: true, mediaError: result.code });
  if (receiptOf({ id, ch })) confirmDelivery(id);
  return true;
}

// Whether it changed since it was handed, or another one hangs from it.
async function isNeeded(id, ch) {
  const kept = await store.get(id);
  return !!kept?.first || sentList().some(row => row.ch === ch && (row.thread === id || row.refersTo === id));
}

export function holdRefusal({ id, ch }, { reason, clockOffset }) {
  const row = sentList().find(row => row.id === id && row.ch === ch);
  if (!row || row.closed || row.withdrawn) return;
  if (receiptOf(row)) {
    confirmDelivery(id);
    return;
  }
  const isUncertain = reason === "uncertain";
  const state = isUncertain
    ? { closed: reason, closedAt: Date.now() }
    : { resend: reason, refusedAt: Date.now(), resendOffset: clockOffset };
  setItem(id, { ...state, error: true, unsent: undefined, capacity: undefined, notBefore: undefined });
}

const confirmDelivery = id => setItem(id, REFUSAL);

// The computer has some that were taken for refused.
export function reconcileDelivery() {
  for (const item of sentList()) {
    const isRefused = item.resend || item.closed === "uncertain" || (item.error && item.mediaError && !item.editFailed);
    if (isRefused && receiptOf(item)) confirmDelivery(item.id);
  }
}
