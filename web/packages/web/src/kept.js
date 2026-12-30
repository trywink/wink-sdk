// What is kept of each one sent: how it was first handed, how it last went, and how it stands now.
import { sentList, setItem } from "./list.js";
import { KEEP, store } from "./store.js";

// What is kept of one sent: the manifest, how it went, its files while they may go again or are not too large;
// `first`, the manifest, files and row as first handed while that send has no answer; and `back`, the same as it
// last went while a change to it has not gone, to go back to if that change is refused.
export async function keepFor(id, { manifest, files, revision, went, first, back }, mustGo) {
  const size = files.reduce((total, [, blob]) => total + blob.size, 0);
  // went is a copy: a change to the manifest kept here must not change what went.
  await store.put(id, {
    manifest,
    revision,
    files: mustGo || size <= KEEP ? files : [],
    went: went ? JSON.parse(JSON.stringify(went)) : undefined,
    first: first || undefined,
    back: back || undefined,
  });
}

// What reads what is kept of a message and writes it back goes one at a time, in every tab: the change of a card and
// the answer to what went would otherwise write over each other, and the change be lost.
export const inTurn = (id, work) => (navigator.locks ? navigator.locks.request("wink:kept:" + id, work) : work());

// What a row shows of its instruction.
export const shownOf = ({ text, media, fileCount, dur, voiceDur, thumb }) => ({ text, media, fileCount, dur, voiceDur, thumb });

// Before one handed with no answer yet changes here: what was handed is kept, to go again as it was (a send for an
// id is always the same instruction).
export function holdFirst(kept, item) {
  if (item.unsent && item.handed && !kept.first)
    kept.first = { manifest: JSON.parse(JSON.stringify(kept.manifest)), files: kept.files, row: shownOf(item), changed: "text" };
}

// Before one the other side has changes here: what last went is kept, to go back to if the change is refused.
export function holdBack(kept, item) {
  if (!item.unsent && !kept.back)
    kept.back = { manifest: JSON.parse(JSON.stringify(kept.manifest)), files: kept.files, row: shownOf(item) };
}

// A refused edit ends the edit, not the instruction: what is kept and the row go back to it as it last went, and
// nothing new is shown.
export async function restore(id, kept) {
  if (kept?.back) {
    await store.put(id, { manifest: kept.back.manifest, files: kept.back.files, went: kept.went });
    setItem(id, Object.assign({}, kept.back.row, { changed: undefined, notBefore: undefined }));
  } else {
    setItem(id, { changed: undefined, notBefore: undefined });
  }
  return sentList().find(item => item.id === id) || null;
}

export function changeSinceFirst(kept) {
  if (!kept.first) return;
  if (kept.first.changed) return kept.first.changed;
  // With no note of what changed: only the text when both share one file list within the IndexedDB record. If the
  // lists differ, send the replacement even when names coincide.
  return kept.first.files !== kept.files && (kept.first.files?.length || kept.files.length) ? "files" : "text";
}

// `handed`, what was handed: a change made between its being read and its being noted as handed has no `first`.
export function acknowledge(id, known, result, handed) {
  return inTurn(id, async () => {
    const latest = withFirst((await store.get(id)) || known, handed);
    const { manifest, files, revision } = latest;
    const first = latest.first || latest;
    const changed = changeSinceFirst(latest);
    const back = changed ? { manifest: first.manifest, files: first.files, row: first.row } : undefined;
    await keepFor(id, { manifest, files, revision, went: result.went || first.manifest, back }, !!changed);
    setItem(id, {
      text: manifest.text,
      unsent: undefined,
      notBefore: undefined,
      cap: undefined,
      counted: result.counted,
      changed,
      ...(result.expires ? { expires: result.expires } : {}),
    });
  });
}

function withFirst(latest, handed) {
  if (!handed || latest.first) return latest;
  const isReplaced = handed.changed === "files" || latest.revision !== handed.revision;
  const isSame = JSON.stringify(latest.manifest) === JSON.stringify(handed.manifest);
  return isReplaced || !isSame ? { ...latest, first: { ...handed, changed: isReplaced ? "files" : "text" } } : latest;
}

// What one was sent with, from what is kept of it, to send it with another instruction.
export const attachmentOf = (item, manifest, files) => ({
  kind: item.media,
  files,
  context: { app: manifest.app, metadata: manifest.metadata || {} },
  view: manifest.view,
  recording: manifest.recording,
  dur: item.dur,
  voiceDur: item.voiceDur,
  thumb: item.thumb,
});
