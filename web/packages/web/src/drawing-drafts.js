// Each drawing has its own local key. It never joins the outbox until Send.
// Keep that key while editing so a reload also recovers a reply in its original thread.
import { arrived, stillArriving } from "./capture.js";
import { c } from "./config.js";
import { showNotice } from "./notice.js";
import { L } from "./text.js";
import { render } from "./render.js";
import { forgetLocal, readLocal, store } from "./store.js";

const prefix = "draft:drawing:";
const removal = key => "wink-remove-" + key;
const drafts = new Map();
const writing = new Map();
let loading;

export const drawings = (channel = c.channel()) =>
  [...drafts.values()].filter(item => item.channel === channel).sort((a, b) => b.at - a.at);

export const savingDrawing = key => writing.has(key) || stillArriving(drafts.get(key)?.pending);

export function loadDrawings() {
  loading ??= readDrawings();
  return loading;
}

async function readDrawings() {
  const keys = (await store.keys()).filter(key => String(key).startsWith(prefix));
  // A refresh or thumbnail can render while IndexedDB is reading the next
  // record. Publish the entire list together, never a partial Inbox.
  const loaded = await Promise.all(keys.map(key => store.get(key)));
  for (const [index, key] of keys.entries()) {
    const item = loaded[index];
    if (item?.removed || readLocal(removal(key))) {
      forgetDrawing(key);
      continue;
    }
    if (item?.key !== key || drafts.has(key) || writing.has(key)) continue;
    if (item.bytes) item.pending.files = item.bytes.map(([name, type, data]) => [name, new Blob([data], { type })]);
    delete item.bytes;
    drafts.set(key, item);
  }
  render();
}

export function forgetDrawing(key) {
  drafts.delete(key);
  writing.delete(key);
  // Remember the intent synchronously, including a reload during the transaction.
  try {
    localStorage.setItem(removal(key), "1");
  } catch {
    // When site storage is blocked, try replacing the stale record on failure.
  }
  return removeDrawing(key);
}

// Cleanup never goes through Send, even when resumed on another page load.
async function removeDrawing(key, delay = 1000) {
  try {
    await store.remove(key);
    forgetLocal(removal(key));
  } catch {
    if (delay === 1000) {
      showNotice(L("Couldn’t remove the local draft. Wink will retry."));
      if (!readLocal(removal(key))) await store.commit(key, { removed: true }).catch(() => {});
    }
    setTimeout(() => removeDrawing(key, Math.min(delay * 2, 60000)), delay);
  }
}

export function saveDrawing({ channel, pending, words, thread, answer, key }, archived) {
  key ??= prefix + Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  const item = { key, channel, pending, words, thread, answer, archived, at: Date.now() };
  if (archived) drafts.set(key, item);
  else drafts.delete(key);
  persist(item);
  // The card can be put away before the page's resources finish loading.
  if (archived && stillArriving(pending))
    arrived(pending).then(() => {
      if (drafts.get(key) === item) persist(item);
    });
  return key;
}

// Private WebKit can store ArrayBuffers but refuses Blob values in IndexedDB.
// Never let a slow read recreate a deleted draft or replace newer words.
async function persist(item) {
  const { key, pending } = item;
  const ticket = {};
  writing.set(key, ticket);
  try {
    try {
      // Start committing in the same turn as the outside tap. Waiting for
      // IndexedDB to auto-commit lets a reload abort the last draft.
      await store.commit(key, item, true);
    } catch (error) {
      if (writing.get(key) !== ticket) return;
      if (error?.name === "QuotaExceededError") throw error;
      const bytes = await Promise.all(pending.files.map(async ([name, file]) => [name, file.type, await file.arrayBuffer()]));
      if (writing.get(key) === ticket) await store.commit(key, { ...item, pending: { ...pending, files: [] }, bytes }, true);
    }
  } catch {
    // The live editor or the Inbox map still owns the original files.
    if (writing.get(key) !== ticket) return;
    if (drafts.get(key) === item) item.temporary = true;
    if (item.channel === c.channel()) {
      showNotice(L("Couldn’t save this draft. It’s only in this tab until you reload or close it."));
    }
  } finally {
    if (writing.get(key) === ticket) {
      writing.delete(key);
      if (drafts.get(key) === item) render();
    }
  }
}
