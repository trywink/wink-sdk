// What this browser kept of a channel goes when another one takes its place.
import { cardSession, draftKeys, pending, stash } from "./card.js";
import { c } from "./config.js";
import { forgetDelivery } from "./delivery.js";
import { text } from "./dom.js";
import { drawings, forgetDrawing, loadDrawings } from "./drawing-drafts.js";
import { resolvedHeard } from "./follow-ups.js";
import { forgetSignals } from "./kept-signals.js";
import { keep, sentList, waits } from "./list.js";
import { facts } from "./signals.js";
import { RECEIPTS, RESOLVED, rewriteKept, store } from "./store.js";
import { receipts } from "./tasks.js";
import { forgetThreads } from "./threads.js";
import { pictureName, pictures } from "./thumbnail.js";

// Something of a channel has not reached the computer: a task or an edit still to go, or a card half written.
export function hasUnsent(ch) {
  const hasDraft = cardSession.channel === ch && !!(pending || stash || text.value.trim());
  return hasDraft || drawings(ch).length > 0 || sentList().some(item => item.ch === ch && waits(item));
}

// As on iOS: its tasks and their files, its conversations and its drafts. `forgetTransport` ends it, once they are gone.
export async function forgetChannel(ch, forgetTransport) {
  const gone = sentList().filter(item => item.ch === ch);
  const keys = new Set(gone.flatMap(({ id, previousIDs }) => [id, ...(previousIDs || [])]));
  const drafts = draftKeys(ch);
  const draft = await store.get(drafts[0]);
  keep(sentList().filter(item => item.ch !== ch));
  const removeOwn = kept => {
    for (const key of Object.keys(kept)) if (key.startsWith(ch + "/")) delete kept[key];
  };
  const id = c.channelID(ch);
  removeOwn(receipts);
  removeOwn(resolvedHeard);
  rewriteKept(RECEIPTS, removeOwn);
  rewriteKept(RESOLVED, removeOwn);
  forgetThreads(ch);
  forgetSignals(id);
  c.setPresence(ch, null);
  delete facts[ch];
  await loadDrawings();
  const archived = drawings(ch);
  await Promise.all(archived.map(item => forgetDrawing(item.key)));
  const names = [...archived.map(item => item.pending.thumb), ...gone.map(({ thumb }) => thumb), draft?.pending?.thumb]
    .map(pictureName)
    .filter(Boolean);
  for (const name of names) {
    pictures.delete(name);
    keys.add(name);
  }
  await Promise.all([...keys, ...drafts].map(key => store.del(key)));
  await forgetDelivery(ch);
  await forgetTransport();
}
