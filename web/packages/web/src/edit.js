// The edit of one that the other side has.
import { c } from "./config.js";
import { flushUnsent } from "./flush.js";
import { hand, handing, replayLongText, via } from "./handing.js";
import { attachmentOf, inTurn, keepFor, restore, shownOf } from "./kept.js";
import { textLeft } from "./limits.js";
import { receiptOf, sentList, setItem } from "./list.js";
import { isRefusedForGood, mediaProblem, tooLong } from "./refusals.js";
import { send } from "./send.js";
import { paused } from "./signals.js";
import { store } from "./store.js";
import { markExpired } from "./sync.js";
import { withdrawOne } from "./take-back.js";
import { due } from "./waiting.js";

// An edit of one the other side has (a new text, "text", or new files, "files"), as the item and the store now hold
// it; the same rules as a send. Resolves to what it came to.
export async function editOne(item, what) {
  const { id, ch } = item;
  const change = item.changed === "files" ? "files" : what;
  // One edit of an id at a time: a change made while one is in flight is kept, and goes once that one is answered.
  if (!due(rowOf(id) || item) || handing.has(id)) {
    setItem(id, { changed: change });
    return "waiting";
  }
  handing.add(id); // marked before the first await: a second path that checks meanwhile waits (hand() lets it go)
  let kept;
  let transport;
  try {
    kept = await store.get(id);
    if (kept && !paused(ch)) transport = await via(ch);
  } catch {
    kept = null;
  }
  if (!kept || !transport) {
    handing.delete(id);
    return kept ? "unreachable" : "taken";
  }

  const edit = editOf(item, change, kept);
  const result = await handEdit(edit, transport);
  if (result.code === "text_too_long") return "held";
  const row = rowOf(id);
  if (!row) return result.is;
  // Withdrawn while it went: the withdrawal follows it.
  if (row.withdrawn) {
    await withdrawOne(row);
    return result.is;
  }
  const isSettled = await inTurn(id, () => settle(edit, row, result));
  if (isSettled) return result.is;
  return followUp(edit, row, result);
}

const rowOf = id => sentList().find(row => row.id === id);

// What goes: new files on a manifest built afresh, or the new text on how it last went.
function editOf(item, change, kept) {
  const hasNewFiles = change === "files";
  return {
    item,
    change,
    kept,
    manifest: hasNewFiles ? kept.manifest : { ...(kept.went || kept.manifest), text: kept.manifest.text },
    files: hasNewFiles ? kept.files : [],
    // To know whether it changed again while this one was in flight.
    keptText: JSON.stringify(kept.manifest),
  };
}

function handEdit({ item, manifest, files }, transport) {
  // The computer has it: nothing can be edited there, and how its files went is no longer kept. A correction follows.
  if (c.sealed(item.ch) && receiptOf(item)) {
    handing.delete(item.id);
    return { is: "taken" };
  }
  const isTooLong = textLeft(manifest.text) < 0;
  return hand(item.id, () => (isTooLong ? replayLongText(transport, manifest, files, true) : transport.edit(manifest, files)));
}

// Notes what the answer says when it ends the edit, or when another change waits behind it. True when nothing is left
// to do here.
async function settle(edit, row, result) {
  const { item, kept, keptText } = edit;
  const latest = (await store.get(item.id)) || kept;
  const hasChangedAgain = latest.revision !== kept.revision || JSON.stringify(latest.manifest) !== keptText;
  const isAnswered = !["unreachable", "taken", "gone"].includes(result.is);
  if (hasChangedAgain && isAnswered) {
    await letNextChangeGo(edit, row, latest, result);
    return true;
  }
  if (result.is === "accepted") {
    setItem(item.id, { editFailed: undefined, mediaError: undefined, tooLong: undefined, refusedAs: undefined });
    await keepFor(item.id, { manifest: kept.manifest, files: kept.files, went: result.went || edit.manifest }, false);
    const expiry = result.expires ? { expires: result.expires } : {};
    setItem(item.id, { changed: undefined, notBefore: undefined, cap: undefined, ...expiry });
    return true;
  }
  if (!isRefusedForGood(result)) return false;
  await failEdit(item, kept, result);
  return true;
}

// Changed again while this edit was in flight: that change goes next, whatever this one came to.
async function letNextChangeGo({ item, kept, keptText, manifest }, row, latest, result) {
  if (result.is === "accepted") {
    const back = { manifest: JSON.parse(keptText), files: kept.files, row: shownOf(item) };
    const { files, revision } = latest;
    await keepFor(item.id, { manifest: latest.manifest, files, revision, went: result.went || manifest, back }, true);
    if (result.expires) setItem(item.id, { expires: result.expires });
  }
  setItem(item.id, {
    text: latest.manifest.text,
    changed: row.changed || "text",
    notBefore: result.retryAt || undefined,
    cap: result.cap,
  });
  flushUnsent();
}

// The edit ends, and the instruction goes back to how it last went.
async function failEdit(item, kept, refusal) {
  await restore(item.id, kept);
  const mediaError = mediaProblem(refusal.code) ? refusal.code : undefined;
  setItem(item.id, { editFailed: true, mediaError, tooLong: tooLong(refusal) });
}

// What is left to do with an edit that did not end: a correction, a mark, or another try later.
async function followUp({ item, change, kept }, row, result) {
  if (result.is === "taken") {
    const refusal = await correct(item, change, kept);
    if (!refusal) return result.is;
    // A definitive refusal cannot succeed on the next polling round. A transient failure still queues normally.
    await failEdit(item, kept, refusal);
    return "refused";
  }
  if (result.is === "gone" || result.is === "newID") {
    // The other side holds it no longer: it expired there with no receipt.
    if (!receiptOf(row)) markExpired(row);
    return result.is;
  }
  setItem(item.id, { changed: change, notBefore: result.retryAt || undefined, cap: result.cap });
  return result.is === "refused" ? "held" : result.is;
}

// Too late to edit: a correction goes after it, made before the edit is let go (if the page is closed between the two,
// the correction goes twice rather than never). Gives the refusal when it was refused for good.
async function correct(item, change, { manifest, files }) {
  let refusal;
  const correction = await send({
    channel: item.ch,
    text: manifest.text,
    attachment: change === "files" && files.length ? attachmentOf(item, manifest, files) : null,
    kind: "correction",
    refersTo: item.id,
    onPermanentFailure: result => {
      refusal = result;
    },
  });
  if (!correction) return refusal;
  setItem(item.id, { changed: undefined, notBefore: undefined });
  return null;
}
