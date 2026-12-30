// The list of what this browser sent (localStorage), and the receipts the agent wrote for it.
import { c } from "./config.js";
import { noteChange, readChanges, settleChanges, withChanges } from "./list-changes.js";
import { mediaRejected } from "./refused.js";
import { SENT, WAITING, store } from "./store.js";
import { hasEnded, receipts, stateOf } from "./tasks.js";

// How many rows are listed, whatever they are at.
const LISTED = 80;
// How many tasks the relay lets a channel have open.
const MOST_OPEN = 20;

// The page may clear localStorage under the overlay: the list as this tab last had it takes over.
let lastList = null;
let copied = null;

function listed() {
  try {
    lastList = localStorage.getItem(SENT) ?? lastList;
  } catch {
    // Blocked.
  }
  try {
    return JSON.parse(lastList || "[]");
  } catch {
    return [];
  }
}

// Everything sent from this browser, the newest first.
export const sentList = () => withChanges(listed());

// A withdrawn one is out of the queue at once, while its withdrawal waits for an answer.
export const mine = () => sentList().filter(item => item.ch === c.channel() && !item.retried && !item.withdrawn);

export const receiptOf = ({ ch, id }) => receipts[ch + "/" + id];

// Something of it has still to go, or the user has still to decide about it.
export const waits = item =>
  !!(item.resend || item.unsent || item.changed || item.withdrawn || item.closed === "uncertain" || mediaRejected(item));

// Writing it.

export function keep(items) {
  const before = new Map(sentList().map(item => [item.id, JSON.stringify(item)]));
  try {
    const rows = JSON.stringify(stayingOf(items));
    settleChanges(listed());
    // With no room left, the list goes before the changes it already had.
    try {
      localStorage.setItem(SENT, rows);
    } catch {
      settleChanges(listed(), 0);
      localStorage.setItem(SENT, rows);
    }
    for (const row of JSON.parse(rows)) {
      if (before.get(row.id) !== JSON.stringify(row)) noteChange(row.id, row);
      before.delete(row.id);
    }
    for (const id of before.keys()) noteChange(id);
  } catch {
    // Full.
  }
  copyWaiting();
}

// The last ones, and any that has not ended or that another one needs.
function stayingOf(items) {
  const needed = new Set();
  for (const { id, thread, refersTo, mediaError, closed } of items)
    if (mediaError || closed === "uncertain") for (const other of [id, thread, refersTo]) needed.add(other);
  const isOver = item => ["done", "failed", "discarded"].includes(stateOf(item));
  const hasToGo = item => item.resend || item.unsent || item.changed || item.withdrawn;
  return items.filter((item, index) => index < LISTED || needed.has(item.id) || hasToGo(item) || !isOver(item));
}

export function copyWaiting() {
  const rows = sentList().filter(waits);
  const written = JSON.stringify(rows);
  if (written === copied) return;
  copied = written;
  store.put(WAITING, rows);
}

export const remember = item => keep([item].concat(sentList()));

export const setItem = (id, change) => keep(sentList().map(item => (item.id === id ? Object.assign(item, change) : item)));

export function forget(id) {
  keep(sentList().filter(item => item.id !== id));
  store.del(id);
}

// The room of the other side.

// Until when no other file is tried on a channel, after the relay said there is no room: the first in line asks for all.
export const noRoom = Object.create(null);

export function atCapacity({ attachments, thread, refersTo }, ch) {
  if (!c.sealed(ch)) return false;
  if (attachments?.length && noRoom[ch] > Date.now()) return true;
  const isActive = item => {
    const isTask = !item.outside && !item.thread && !item.refersTo;
    return item.ch === ch && isTask && !item.unsent && !item.error && !hasEnded(receiptOf(item));
  };
  const active = sentList().filter(isActive);
  const root = thread || refersTo;
  return active.length >= MOST_OPEN && !active.some(({ id }) => id === root);
}

export function setUpList() {
  readChanges();
}
