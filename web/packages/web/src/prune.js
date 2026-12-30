// Files are kept only while they may be needed: until done, or a day after failing.
import { pending } from "./card.js";
import { c } from "./config.js";
import { via } from "./handing.js";
import { timeOf } from "./ids.js";
import { inTurn } from "./kept.js";
import { receiptOf, sentList, waits } from "./list.js";
import { store } from "./store.js";
import { finishedAt, stateOf } from "./tasks.js";
import { PICTURED, pictureName, pictures } from "./thumbnail.js";
import { DAY } from "./time.js";

const HOUR = 3_600_000;

export async function prune() {
  const rows = new Map(sentList().map(item => [item.id, item]));
  const keys = await store.keys();
  const pictured = await picturesInUse(rows.values(), keys);
  for (const key of keys) {
    if (String(key).startsWith(PICTURED)) prunePicture(key, pictured);
    else if (rows.has(key)) await pruneSent(rows.get(key));
    else pruneOrphan(key);
  }
}

// Those of the rows and of the cards of any channel.
async function picturesInUse(rows, keys) {
  const names = new Set([...rows, pending].map(item => pictureName(item?.thumb)));
  for (const key of keys) {
    if (!/^draft:/.test(key)) continue;
    const draft = await store.get(key);
    names.add(pictureName(draft?.pending?.thumb));
  }
  return names;
}

// An hour's grace: another tab's card may still be open.
function prunePicture(name, pictured) {
  const madeAt = parseInt(name.slice(PICTURED.length), 36);
  if (pictured.has(name) || madeAt > Date.now() - HOUR) return;
  pictures.delete(name);
  store.del(name);
}

// No row, so nothing waits for it. A day's grace: another tab keeps the files just before it writes the row.
function pruneOrphan(id) {
  if (/^\d{8}T\d{6}Z-/.test(id) && timeOf(id) < Date.now() - DAY) store.del(id);
}

async function pruneSent(item) {
  if (waits(item) || item.ch !== c.channel()) return;
  if (receiptOf(item)) await forgetJourney(item);
  // Done, failed or discarded: kept while it is listed («Done» keeps a day), so its capture or video can be seen.
  const isOver = ["done", "failed", "discarded"].includes(stateOf(item)) && Date.now() - finishedAt(item) > DAY;
  if (item.retried || isOver) store.del(item.id);
}

// Once the computer has it no edit can follow: how it travelled (on a sealed channel, its files' keys) goes.
function forgetJourney({ id, ch }) {
  return inTurn(id, async () => {
    const kept = await store.get(id);
    const row = sentList().find(item => item.id === id);
    if (!row || waits(row)) return; // changed meanwhile
    if (c.sealed(ch) && kept?.went) {
      const transport = await via(ch);
      await transport.release?.(id);
    }
    if (kept?.went || kept?.first || kept?.back) await store.put(id, { manifest: kept.manifest, files: kept.files });
  });
}
