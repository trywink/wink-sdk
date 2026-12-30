// localStorage can lag behind IndexedDB on disk. A sealed delivery's cursor must never outrun its reply.
import { sentList } from "./list.js";
import { CHANGED } from "./list-changes.js";
import { RECEIPTS, SENT, forgetLocal, readLocal, store } from "./store.js";
import { THREADS } from "./threads.js";

const keyOf = ch => "wink-delivery:" + ch;
const read = key => JSON.parse(localStorage.getItem(key) || "{}");

// The transport awaits this before committing its cursor. Keep one copy per channel, including the rows its replies
// belong to. Write the marker last, so a browser that kept the marker also kept the preceding localStorage changes.
export async function saveDelivery(ch) {
  try {
    const key = keyOf(ch);
    const rows = sentList().filter(row => row.ch === ch);
    const receipts = Object.fromEntries(Object.entries(read(RECEIPTS)).filter(([id]) => id.startsWith(ch + "/")));
    const marker = crypto.randomUUID();
    await store.commit(key, { marker, at: Date.now(), rows, receipts, thread: read(THREADS)[ch] });
    localStorage.setItem(key, marker);
    return true;
  } catch {
    return false;
  }
}

// On a fresh load, repair an older list before it can resend anything. An app clearing localStorage still gets only
// the previous recovery of pending rows. A current marker leaves later edits and removals alone.
export async function restoreDelivery(ch) {
  const sent = readLocal(SENT);
  if (sent === undefined) return;
  if (sent === null) return forgetDelivery(ch);
  const key = keyOf(ch);
  const marker = readLocal(key);
  const saved = await store.get(key);
  if (!saved || marker === saved.marker || marker !== readLocal(key) || readLocal(SENT) == null) return;
  const rows = JSON.parse(localStorage.getItem(SENT));
  const receipts = read(RECEIPTS);
  const threads = read(THREADS);
  const stale = [];
  for (const row of saved.rows) {
    const change = CHANGED + row.id;
    const index = rows.findIndex(item => item.id === row.id);
    if (read(change).at > saved.at || (index !== -1 && rows[index].ch !== ch)) continue;
    if (index === -1) rows.push(row);
    else rows[index] = row;
    stale.push(change);
  }
  Object.assign(receipts, saved.receipts);
  if (saved.thread) threads[ch] = saved.thread;
  localStorage.setItem(SENT, JSON.stringify(rows.sort((a, b) => b.at - a.at)));
  localStorage.setItem(RECEIPTS, JSON.stringify(receipts));
  if (saved.thread) localStorage.setItem(THREADS, JSON.stringify(threads));
  for (const change of stale) forgetLocal(change);
  localStorage.setItem(key, saved.marker);
}

export async function forgetDelivery(ch) {
  const key = keyOf(ch);
  forgetLocal(key);
  await store.del(key);
}
