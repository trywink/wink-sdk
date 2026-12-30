// A round with the other side, and what other tabs changed.
import { c } from "./config.js";
import { flushUnsent } from "./flush.js";
import { via } from "./handing.js";
import { clockOffset, tooOld } from "./ids.js";
import { copyWaiting, forget, receiptOf, sentList, setItem } from "./list.js";
import { CHANGED, readChange } from "./list-changes.js";
import { prune } from "./prune.js";
import { reconcileDelivery } from "./refused.js";
import { render } from "./render.js";
import { RECEIPTS, SENT } from "./store.js";
import { closeWaiting } from "./take-back.js";
import { receipts, stateOf } from "./tasks.js";
import { THREADS, threadsCame } from "./threads.js";

export let reachable = false;
// How many are going on.
export let rounds = 0;

export function needsDelivery(ch) {
  return sentList().some(item => {
    if (item.ch !== ch || item.closed || item.retried || item.resend || item.error) return false;
    if (item.withdrawn || item.changed) return true;
    if (item.unsent && item.notBefore > Date.now()) return false;
    return ["toSend", "working"].includes(stateOf(item));
  });
}

export async function refresh(wake = false, { periodic = false } = {}) {
  const ch = c.channel();
  expire();
  rounds++;
  try {
    const transport = await via(ch);
    // A scheduled round with no delivery work only maintains local state, even on a transport without idle().
    if ((periodic || transport.idle) && (document.hidden || !needsDelivery(ch))) {
      transport.idle?.();
      reachable = false;
    } else {
      if (wake) transport.wake?.();
      reachable = (await transport.refresh()) === true;
    }
  } catch {
    reachable = false; // offline: as it was
  }
  rounds--;
  render();
  if (reachable) flushUnsent();
  // Finished tasks must lose their keys and files even when this channel has no more network work.
  prune();
}

// What passed the time the other side said it lets it go, with no receipt: failed, since the computer never had it. One
// with a receipt is the computer's to end. Also one still to send whose id is older than the relay takes: it shows as
// expired. Judged on the clock corrected as the other side said.
function expire() {
  const now = Date.now() + clockOffset * 1000;
  const isPast = ({ id, expires, unsent }) => (expires && expires <= now) || (unsent && tooOld(id));
  for (const item of sentList()) if (isPast(item) && !item.error && !receiptOf(item)) markExpired(item);
}

export function markExpired({ id, ch, withdrawn }) {
  if (c.sealed(ch)) closeWaiting(ch, id, "expired");
  else if (withdrawn) forget(id);
  else setItem(id, { error: true, unsent: undefined, changed: undefined, notBefore: undefined, expires: undefined });
}

// Another tab wrote what is kept.
function takeFromTab({ key, newValue }) {
  if (key?.startsWith(CHANGED)) {
    const before = JSON.stringify(sentList());
    readChange(key);
    if (JSON.stringify(sentList()) === before) return; // the list had said it already
  } else if (![SENT, RECEIPTS, THREADS].includes(key)) return;
  copyWaiting();
  if (key === RECEIPTS) Object.assign(receipts, JSON.parse(newValue || "{}"));
  if (key === THREADS) threadsCame(newValue);
  else reconcileDelivery();
  render();
}

export function setUpSync() {
  window.addEventListener("storage", takeFromTab);
}
