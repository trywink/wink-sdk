// What each task is at: its receipts, its state and its group in the Inbox.
import { asked, handing, line } from "./handing.js";
import { mine, receiptOf } from "./list.js";
import { mediaRejected } from "./refused.js";
import { retrying } from "./retry.js";
import { lightWords, shown } from "./signals.js";
import { RECEIPTS, readKept } from "./store.js";
import { L } from "./text.js";
import { messagesOf } from "./threads.js";
import { DAY, STALE } from "./time.js";

// The last receipts that came are kept too: with the server away (a reload included) the queue still knows what is
// where. Until some came, only what never reached the server counts as waiting.
export let receipts;
export let loaded;

export function receiptsCame() {
  loaded = true;
}

// A later receipt replaces an earlier one, never the other way round: done/failed over working over received.
const RANK = { received: 1, working: 2, done: 3, failed: 3 };

export function take(ch, receipt) {
  if (!receipt?.id || !RANK[receipt.state]) return;
  const key = ch + "/" + receipt.id;
  const kept = receipts[key];
  const advance = kept ? RANK[receipt.state] - RANK[kept.state] : 1;
  const isLater = advance > 0 || (advance === 0 && String(receipt.at || "") >= String(kept.at || ""));
  if (isLater) receipts[key] = receipt;
}

export const hasEnded = receipt => receipt?.state === "done" || receipt?.state === "failed";

// When a receipt was written, or null.
export function receiptAt(receipt) {
  const time = receipt?.at ? Date.parse(receipt.at) : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

// Its state: to send (no receipt yet) → in progress (received, working) → done or failed; «Done» keeps a day of them. One in
// progress whose last receipt is a day old is «Discarded»: here only, nothing goes to the server.
export function stateOf(item) {
  if (item.error) return "failed";
  const receipt = !item.unsent && receiptOf(item);
  if (!receipt) return item.outside ? "working" : "toSend"; // one from outside is at the host already
  if (hasEnded(receipt)) return receipt.state;
  const time = receiptAt(receipt);
  const isStale = time != null && Date.now() - time >= STALE;
  return isStale ? "discarded" : "working";
}

// One that failed three times by itself is still tried, and says so where it is instead of coming and going.
export const failedSends = new Map();
export const stuck = item => !!item.unsent && (failedSends.get(item.id) || 0) >= 3;

// Where one still to send is, as iOS's `DeliveryActivity`: on its way («sending»), or with the other side as it is
// here, which has not taken it yet («waiting»). Null: it is here, for its «Send».
export function activityOf(item) {
  if (stateOf(item) !== "toSend" || item.withdrawn || stuck(item)) return null;
  const isGoing = [handing, asked, line.true, line.false].some(ids => ids.has(item.id));
  if (isGoing) return "sending";
  return item.unsent || item.changed ? null : "waiting";
}

export function activityText(item) {
  const activity = activityOf(item);
  return activity && L(activity === "sending" ? "Sending" : "Waiting for your computer");
}

// As the queue shows it: in progress from the moment it is sent.
export const shownState = item => (activityOf(item) ? "working" : stateOf(item));

// Where one is that the computer took in and no agent has started: in the agent's queue, or on the computer with nobody to
// take it.
export function heldText(name) {
  const { light } = shown();
  if (light === "echo") return lightWords(light);
  if (light === "attended") return L("queued for %@", name);
  return light === "unattended" ? L("no agent · on your computer") : L("on your computer");
}

export function finishedAt(item) {
  if (item.resend) return item.refusedAt || item.at;
  const receipt = receiptOf(item);
  const time = receiptAt(receipt);
  if (time == null) return item.closedAt || item.at;
  return hasEnded(receipt) ? time : time + STALE; // a discarded one ended when it went stale
}

// The tasks by where they are.
export function groups() {
  const toSend = [];
  const working = [];
  const done = [];
  for (const item of mine()) {
    // A message is inside its task's conversation.
    const isMessage = item.thread && !item.resend && item.closed !== "uncertain";
    if (item.diagnostic || isMessage) continue;
    // A provisional retry can already be in the journal, even under a renewed ID. The original
    // remains its only conversation in the Inbox and the thread navigator until the retry settles.
    if (!item.thread && item.retryOf && retrying({ ch: item.ch, id: item.retryOf })) continue;
    const state = shownState(item);
    if (state === "toSend") toSend.push(item);
    else if (state === "working") working.push(item);
    else if (staysListed(item)) done.push(item);
  }
  // The list is newest first. What is still to end goes as it leaves: the oldest first.
  toSend.reverse();
  working.reverse();
  done.sort((a, b) => finishedAt(b) - finishedAt(a));
  return { toSend, working, done };
}

// Done, failed or discarded: for a day, or while something of it asks for the user.
const staysListed = item =>
  !!item.resend ||
  mediaRejected(item) ||
  item.closed === "uncertain" ||
  Date.now() - finishedAt(item) < DAY ||
  messagesOf(item).some(message => mediaRejected(message));

export function setUpTasks() {
  const kept = readKept(RECEIPTS);
  receipts = kept || {};
  loaded = !!kept;
}
