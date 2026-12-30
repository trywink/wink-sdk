// The changes to the list that not every tab may have seen.
//
// Every tab writes the list whole, and may do it before it has seen what another has just written: the last to
// write would take the other's change away. So each row changed is also written under a key of its own, where no
// other row's change can reach it, and it counts over what the list says of it.
import { SENT, forgetLocal, readKept, readLocal } from "./store.js";

export const CHANGED = SENT + ":";
// How long every tab has to see a change in the list, in milliseconds.
const SETTLED = 60_000;

// By id, when each row changed and the row, which is missing when it was taken out.
const changes = new Map();

// The rows with the changes over them, the newest first.
export function withChanges(rows) {
  for (const [id, { row }] of changes) {
    const index = rows.findIndex(other => other.id === id);
    if (row) placeRow(rows, index, structuredClone(row));
    else if (index >= 0) rows.splice(index, 1);
  }
  return rows;
}

function placeRow(rows, index, row) {
  if (index >= 0) {
    rows[index] = row;
    return;
  }
  const next = rows.findIndex(other => !(other.at > row.at));
  rows.splice(next < 0 ? rows.length : next, 0, row);
}

export function readChange(key) {
  const id = key.slice(CHANGED.length);
  const change = readKept(key);
  if (change?.at) changes.set(id, change);
  else if (readLocal(SENT) != null) changes.delete(id); // settled in another tab, not the page clearing it all
}

export function readChanges() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(CHANGED)) readChange(key);
  } catch {
    // Blocked.
  }
}

// All of them again: when a page comes back whole from the browser's memory, nobody told it what others changed meanwhile.
export function rereadChanges() {
  if (readLocal(SENT) != null) changes.clear();
  readChanges();
}

export function noteChange(id, row) {
  const change = { at: Date.now(), row };
  try {
    localStorage.setItem(CHANGED + id, JSON.stringify(change));
    changes.set(id, change);
  } catch {
    // Full: the list alone, never an older change.
    forgetLocal(CHANGED + id);
    changes.delete(id);
  }
}

// The changes that the list, `rows`, already has, once every tab has had time to see it, need no key of their own.
export function settleChanges(rows, age = SETTLED) {
  const written = new Map(rows.map(row => [row.id, JSON.stringify(row)]));
  for (const [id, { at, row }] of changes) {
    const isOld = Math.abs(Date.now() - at) >= age;
    const isInList = written.get(id) === (row ? JSON.stringify(row) : undefined);
    if (!isOld || !isInList) continue;
    changes.delete(id);
    forgetLocal(CHANGED + id);
  }
}
