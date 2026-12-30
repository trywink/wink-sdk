// Taking back what was sent: a withdrawal, or a cancellation when the agent has it.
import { c } from "./config.js";
import { canDiscardLocal } from "./discard.js";
import { hand, handing, via } from "./handing.js";
import { forget, keep, receiptOf, sentList, setItem } from "./list.js";
import { isRefusedForGood } from "./refusals.js";
import { render } from "./render.js";
import { send } from "./send.js";
import { paused } from "./signals.js";
import { refresh } from "./sync.js";

// Ends one, and what hangs from it, without a receipt: withdrawn or expired.
export function closeWaiting(ch, id, reason) {
  const rows = sentList();
  const children = rows.filter(row => row.ch === ch && (row.thread === id || row.refersTo === id));
  for (const row of rows) {
    const isIt = row.ch === ch && row.id === id;
    if ((!isIt && !children.includes(row)) || receiptOf(row)) continue;
    Object.assign(row, {
      closed: reason,
      withdrawn: undefined,
      unsent: undefined,
      changed: undefined,
      error: true,
      capacity: undefined,
      notBefore: undefined,
      expires: undefined,
      closedAt: Date.now(),
    });
    if (isIt) row.countedChild = children.some(child => child.counted);
    release(row);
  }
  keep(rows);
}

async function release({ id, ch }) {
  try {
    const transport = await via(ch);
    await transport.release?.(id);
  } catch {
    // It only cleans up what this browser kept of it.
  }
}

const sendCancellation = ({ id, text }) =>
  send({ text: text.length > 80 ? text.slice(0, 80) + "…" : text, kind: "cancellation", refersTo: id });

// One the agent has is cancelled with a cancellation after it. One never handed to the transport only leaves the list;
// one handed over (answered or not: the other side may have it) leaves the queue at once, and its withdrawal is kept
// until the other side answers it.
export async function cancel(item, isTaken) {
  const { id, ch } = item;
  // Or refused by a limit: the other side has nothing.
  const neverWent = item.unsent && (!item.handed || canDiscardLocal(item));
  if (isTaken) await sendCancellation(item);
  else if (neverWent) {
    if (c.sealed(ch)) closeWaiting(ch, id, "withdrawn");
    else forget(id);
  } else {
    setItem(id, { withdrawn: true, notBefore: undefined });
    render();
    // Going right now: the withdrawal follows when it is answered, so it cannot overtake it.
    if (!handing.has(id)) await withdrawOne(sentList().find(row => row.id === id) || item);
  }
  refresh();
}

// One at a time, whichever tab or round asks: a second one, with the first still waiting for its answer, would
// send its cancellation again.
const withdrawing = new Set();

// Gives what the other side said of it, or "held" while another one is asking.
export async function withdrawOne(item) {
  const { id, ch } = item;
  if (withdrawing.has(id)) return "held";
  withdrawing.add(id);
  const run = async () => {
    const row = sentList().find(row => row.id === id && row.ch === ch);
    return row && !row.withdrawn ? "held" : takeBack(row || item);
  };
  try {
    if (!navigator.locks) return await run();
    return await navigator.locks.request("wink:withdraw:" + ch + ":" + id, { ifAvailable: true }, lock => (lock ? run() : "held"));
  } finally {
    withdrawing.delete(id);
  }
}

async function takeBack(item) {
  const { id, ch } = item;
  if (paused(ch)) return "unreachable";
  const transport = await via(ch);
  const result = await hand(id, () => transport.withdraw(id));
  const isRefused = isRefusedForGood(result);
  const backInQueue = { withdrawn: undefined, notBefore: undefined };
  if (result.is === "taken") {
    // The agent has it: back in the queue, with a cancellation after it, made before the withdrawal is let go.
    if (await sendCancellation(item)) setItem(id, backInQueue);
  } else if (isRefused && !item.unsent) {
    // Refused for good: the withdrawal ends, not the instruction. One the other side accepted is back in the queue
    // as it stood (after a new pairing, one handed under the earlier identity).
    setItem(id, backInQueue);
  } else if (isRefused || ["accepted", "gone", "newID"].includes(result.is)) {
    // Gone, not held there, or refused for good one it never accepted: nothing more to do for it.
    forgetWithdrawn(item, result.is);
  } else if (result.retryAt) setItem(id, { notBefore: result.retryAt });
  return result.is;
}

function forgetWithdrawn({ id, ch, thread, refersTo }, answer) {
  if (c.sealed(ch) && (answer === "accepted" || answer === "gone")) {
    closeWaiting(ch, id, "withdrawn");
    return;
  }
  if (answer === "accepted" && !thread && !refersTo) {
    const isChild = row => row.ch === ch && (row.thread === id || row.refersTo === id);
    for (const child of sentList().filter(isChild)) forget(child.id);
  }
  forget(id);
}
