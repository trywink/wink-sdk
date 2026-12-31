// Each drawing has its own local key. It never joins the outbox until Send.
// Keep that key while editing so a reload also recovers a reply in its original thread.
import { arrived, stillArriving } from "./capture.js";
import { c } from "./config.js";
import { render } from "./render.js";
import { store } from "./store.js";

const prefix = "draft:drawing:";
const drafts = new Map();
const writing = new Map();
let loading;

export const drawings = (channel = c.channel()) =>
  [...drafts.values()].filter(item => item.channel === channel).sort((a, b) => b.at - a.at);

export function loadDrawings() {
  loading ??= readDrawings();
  return loading;
}

async function readDrawings() {
  const keys = (await store.keys()).filter(key => String(key).startsWith(prefix));
  await Promise.all(
    keys.map(async key => {
      const item = await store.get(key);
      if (item?.key !== key || drafts.has(key) || writing.has(key)) return;
      if (item.bytes) item.pending.files = item.bytes.map(([name, type, data]) => [name, new Blob([data], { type })]);
      delete item.bytes;
      drafts.set(key, item);
    }),
  );
  render();
}

export function forgetDrawing(key) {
  drafts.delete(key);
  writing.delete(key);
  return store.del(key);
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
    await store.commit(key, item);
  } catch {
    if (writing.get(key) !== ticket) return;
    const bytes = await Promise.all(pending.files.map(async ([name, file]) => [name, file.type, await file.arrayBuffer()]));
    if (writing.get(key) === ticket) await store.put(key, { ...item, pending: { ...pending, files: [] }, bytes }, true);
  } finally {
    if (writing.get(key) === ticket) writing.delete(key);
  }
}
