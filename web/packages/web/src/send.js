// Sending: the manifest and its files, through the channel's transport. What does not reach the other side
// waits here, to send.
import { captureContext } from "./capture.js";
import { c } from "./config.js";
import { flushUnsent } from "./flush.js";
import { hand, handing, via } from "./handing.js";
import { renew, reserve } from "./identity.js";
import { newID, setClockOffset } from "./ids.js";
import { acknowledge, inTurn, keepFor, restore, shownOf } from "./kept.js";
import { textLeft } from "./limits.js";
import { atCapacity, forget, noRoom, receiptOf, remember, sentList, setItem } from "./list.js";
import { isRefusedForGood, mediaProblem, refusalText, refusedAs, tooLong } from "./refusals.js";
import { holdRefusal, mediaRejected, retainRefusal } from "./refused.js";
import { factsOf, listening, paused, readyForReplies, unavailable } from "./signals.js";
import { store } from "./store.js";
import { markExpired, refresh } from "./sync.js";
import { closeWaiting } from "./take-back.js";
import { CAPACITY_PAUSE, due, outOfTurn } from "./waiting.js";

const MAX_NEW_IDS = 3;

// Sends an instruction, or changes the one of `id`. Resolves to its row, to "taken" or "refused" when that is how a
// change ended, or to null when nothing was made.
export async function send({
  queueOnly = false,
  diagnostic = false,
  id: changedID = null,
  channel,
  text,
  attachment = null,
  kind = null,
  refersTo = null,
  retryOf = null,
  inReplyTo = null,
  thread = null,
  answers = null,
  option = null,
  onRefusal,
  onPermanentFailure,
}) {
  if (c.unbound() || textLeft(text) < 0) return null;
  const ch = channel ?? c.channel();
  if (thread && isEnded(ch, thread)) return null;
  const context = attachment?.context ?? captureContext();
  // One going out. An id, what it answers and the manifest can change on the way: they are read from here.
  const job = {
    id: changedID || newID(),
    isNew: !changedID,
    ch,
    text,
    files: attachment?.files || [],
    attachment,
    queueOnly,
    queuedDuringCut: (queueOnly && thread && (unavailable(ch) || factsOf(ch).resting || factsOf(ch).needsHost)) || undefined,
    diagnostic,
    kind,
    refersTo,
    retryOf,
    inReplyTo,
    thread,
    answers,
    option,
    onRefusal,
    onPermanentFailure,
  };
  job.manifest = manifestOf(job, context);
  await plan(job);
  if (!(await stageNew(job))) return null;
  if (queueOnly && job.isProvisional) {
    // The connection can return while the row is being stored.
    if (job.queuedDuringCut && readyForReplies(ch)) flushUnsent();
    else if (job.queuedDuringCut && factsOf(ch).resting && ch === c.channel()) refresh();
    return sentList().find(row => row.id === job.id && row.ch === ch);
  }

  const answer = await handOver(job);
  if (answer.ended) return answer.ended.row;
  const { result } = answer;
  const ended = await endRefused(job, result);
  if (ended) return ended.row;
  return job.was ? inTurn(job.id, () => keepSent(job, result)) : keepSent(job, result);
}

const rowOf = id => sentList().find(row => row.id === id) || null;

const isEnded = (ch, thread) =>
  sentList().some(row => row.ch === ch && row.id === thread && (row.closed || row.withdrawn || mediaRejected(row)));

// A withdrawal that came late is followed by a cancellation: the mark that holds everything else lets it by.
const goingAway = (row, kind) => row.withdrawn && kind !== "cancellation";

const waitsFor = result => result.is === "unreachable" || (result.is === "refused" && !!result.retryAt);

function manifestOf({ id, text, files, attachment, kind, refersTo, retryOf, inReplyTo, thread, answers, option }, context) {
  const manifest = {
    protocol: "wink/1",
    id,
    createdAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    text,
    app: context.app,
    device: { model: "web", system: navigator.userAgent.slice(0, 160), locale: navigator.language },
  };
  if (files.length)
    manifest.attachments = files.map(([name, blob]) => ({ name, contentType: blob.type || "application/octet-stream", size: blob.size }));
  if (kind) manifest.kind = kind;
  if (refersTo) manifest.refersTo = refersTo;
  if (thread) {
    manifest.thread = thread;
    if (answers) manifest.answers = answers;
    if (answers && option != null) manifest.option = option;
  }
  if (retryOf) manifest.retryOf = retryOf;
  if (inReplyTo) manifest.inReplyTo = inReplyTo;
  if (Object.keys(context.metadata).length) manifest.metadata = context.metadata;
  if (attachment?.view) manifest.view = attachment.view;
  if (attachment?.recording) manifest.recording = attachment.recording;
  return manifest;
}

// Before it goes.

// What there was of it, and whether it goes now or waits.
async function plan(job) {
  const { id, ch, isNew, manifest, files, kind, queueOnly } = job;
  // One the other side has is replaced whole (edit); one it never had is sent. One handed with no answer yet goes
  // again as it was first handed, and this change follows it as an edit once it is answered.
  const was = isNew ? null : rowOf(id);
  const before = was ? await store.get(id) : null;
  const isReplacing = !!was && !was.unsent;
  const isUnanswered = !!was && was.unsent && was.handed;
  // One edit of an id at a time: this change is kept, and goes once the one in flight is answered.
  const isBehind = isReplacing && handing.has(id);
  // Local revisions distinguish simultaneous replacements with identical manifest JSON. The revision is never included
  // in the envelope.
  const revision = was ? (before?.revision || 0) + 1 : 0;

  const parentID = job.thread || job.refersTo;
  const isParentWaiting =
    !!parentID && sentList().some(row => row.ch === ch && row.id === parentID && (row.unsent || row.resend || goingAway(row, kind)));
  // Others of its conversation go first.
  const isOutOfTurn = isNew && !!parentID && outOfTurn(job);
  const waitsForTime = !!was && !due(was);
  const isHeld = queueOnly || waitsForTime || isParentWaiting || isOutOfTurn || paused(ch) || (isNew && atCapacity(manifest, ch));
  const goesNow = !(isHeld || isUnanswered || isBehind);
  if (isReplacing && goesNow) handing.add(id); // marked before the next await: hand() lets it go
  const transport = queueOnly ? null : await via(ch);

  // A change of one the other side has is kept here first, as the text's is, so that a change made while this edit
  // is in flight builds on it; what last went is kept beside it, to go back to if the edit is refused.
  const back = isReplacing && before ? before.back || lastSent(before, was) : null;
  if (isReplacing && goesNow) await store.put(id, { manifest, files, revision, went: before?.went, back });
  const isProvisional = c.sealed(ch) && isNew;
  const state = { was, before, back, revision, isReplacing, isUnanswered, isBehind, isProvisional };
  Object.assign(job, state, { isParentWaiting, waitsForTime, isHeld, goesNow, transport });
}

const lastSent = ({ manifest, files }, row) => ({ manifest, files, row: shownOf(row) });

// What a row says of the files that go with it.
const mediaOf = ({ files, attachment }) => ({
  media: files.length ? attachment.kind : "text",
  fileCount: files.length,
  dur: attachment?.dur,
  voiceDur: attachment?.voiceDur,
  thumb: attachment?.thumb,
});

// A receipt can beat the HTTP answer. Keep the row and its files before the first network call. False when there is
// nothing to go on with.
async function stageNew(job) {
  if (!job.isProvisional) return true;
  const { ch, manifest, files, queueOnly } = job;
  try {
    job.id = await reserve(job.id, { manifest, files });
  } catch {
    return false;
  }
  const { media, fileCount, ...details } = mediaOf(job);
  const row = {
    id: job.id,
    ch,
    diagnostic: job.diagnostic || undefined,
    text: job.text,
    at: Date.now(),
    media,
    fileCount,
    ...(queueOnly ? { ...details, offline: unavailable(ch) || !listening(ch) } : {}),
    queuedDuringCut: job.queuedDuringCut,
    unsent: true,
    handed: job.goesNow,
    kind: job.kind,
    thread: job.thread,
    refersTo: job.refersTo,
    answers: job.answers,
    option: job.option,
    retryOf: job.retryOf,
    inReplyTo: job.inReplyTo,
  };
  return navigator.locks.request("wink:queue", async () => {
    if (!(await followParent(job, row))) return false;
    remember(row);
    return sentList().some(kept => kept.ch === ch && kept.id === job.id);
  });
}

// A parent may have acquired a replacement ID, or ended, while this child was staged. False when the child goes with it.
async function followParent(job, row) {
  const { id, ch, manifest, files, kind } = job;
  const parentID = job.thread || job.refersTo;
  if (!parentID) return true;
  const rows = sentList().filter(other => other.ch === ch);
  const parent = rows.find(other => other.id === parentID) || rows.find(other => other.previousIDs?.includes(parentID));
  const hasEnded = parent ? parent.closed || goingAway(parent, kind) || mediaRejected(parent) : job.isParentWaiting;
  if (hasEnded) {
    await store.del(id);
    return false;
  }
  if (parent && parent.id !== parentID) {
    const field = job.thread ? "thread" : "refersTo";
    row[field] = manifest[field] = job[field] = parent.id;
    await store.put(id, { manifest, files });
  }
  return true;
}

// Its way out.

// Hands it to the transport, when it goes now. Gives the result, or how it `ended` when nothing is left to note.
async function handOver(job) {
  const { ch, files, transport, isNew, isReplacing, isProvisional, goesNow } = job;
  let result = { is: "unreachable" };
  if (goesNow) {
    const { manifest } = job;
    result = await hand(job.id, () => (isReplacing ? transport.edit(manifest, files) : transport.send(manifest, files)));
  }
  if (isReplacing && goesNow) {
    const ended = await letNextChangeGo(job, result);
    if (ended) return { ended };
  }
  // A new one whose id the other side will not take: a new id, on the corrected clock, and again.
  for (let tries = 0; result.is === "newID" && isNew && tries < MAX_NEW_IDS; tries++) {
    const previousID = job.id;
    const ended = await takeNewID(job, result);
    if (ended) return { ended };
    result = await hand(job.id, () => transport.send(job.manifest, files, previousID));
  }
  if (isProvisional && goesNow) {
    const ended = await noteChangedMeanwhile(job, result);
    if (ended) return { ended };
  }
  if (result.is === "newID") result = { is: "unreachable" };
  if (result.cap === "space") noRoom[ch] = Date.now() + CAPACITY_PAUSE;
  if (result.reason === "tooManyOpen") result = { is: "unreachable", capacity: true, retryAt: Date.now() + CAPACITY_PAUSE };
  return { result };
}

// Changed again while this edit was in flight: that change goes next, whatever this one came to.
async function letNextChangeGo(job, result) {
  const { id, manifest, files, text } = job;
  const latest = await store.get(id);
  const hasChanged = latest && (latest.revision !== job.revision || JSON.stringify(latest.manifest) !== JSON.stringify(manifest));
  if (!hasChanged) return null;
  if (result.is === "accepted") {
    const back = { manifest, files, row: { text, ...mediaOf(job) } };
    const { revision } = latest;
    await keepFor(id, { manifest: latest.manifest, files: latest.files, revision, went: result.went || manifest, back }, true);
  }
  setItem(id, { notBefore: result.retryAt || undefined, cap: result.cap });
  if (result.is !== "unreachable") flushUnsent();
  return { row: rowOf(id) };
}

// Another id and, when the other side says it, another clock. It ends here if it goes from the queue instead.
async function takeNewID(job, { clockOffset }) {
  const { id, ch, manifest } = job;
  if (!job.isProvisional) {
    if (clockOffset != null) setClockOffset(clockOffset);
    job.id = newID();
    job.manifest = { ...manifest, id: job.id };
    return null;
  }
  const givenID = await renew({ id, ch }, clockOffset, true);
  const kept = givenID && (await store.get(givenID));
  const isUnchanged = kept && kept.revision == null && JSON.stringify({ ...kept.manifest, id }) === JSON.stringify(manifest);
  if (isUnchanged) {
    job.manifest = kept.manifest;
    job.id = givenID;
    return null;
  }
  // Another tab gave it one, or it changed meanwhile: it goes from the queue, as it stands now.
  if (givenID) {
    handing.delete(givenID);
    setItem(givenID, { handed: undefined });
  }
  flushUnsent();
  const currentID = givenID || (await store.get(id))?.moved || id;
  return { row: sentList().find(row => row.ch === ch && (row.id === currentID || row.previousIDs?.includes(id))) || null };
}

// The first sealed POST can still be in flight when a second card replaces its files. The first result must not
// overwrite that edit.
async function noteChangedMeanwhile({ id }, result) {
  const isAccepted = result.is === "accepted" || result.is === "taken";
  if (!isAccepted && result.is !== "unreachable" && !result.retryAt) return null;
  const latest = await store.get(id);
  if (!latest?.first) return null;
  if (isAccepted) {
    await acknowledge(id, latest, result);
    flushUnsent();
  } else setItem(id, { notBefore: result.retryAt, cap: result.cap, offline: result.is === "unreachable" });
  return { row: rowOf(id) };
}

// Its answer.

// What ends here with no more tries: refused, withdrawn, or already taken by the agent.
async function endRefused(job, result) {
  const { id, ch, isNew, isProvisional, isReplacing, onRefusal, onPermanentFailure } = job;
  const isFinal = isRefusedForGood(result);
  if (result.reason === "withdrawn" && isProvisional) {
    closeWaiting(ch, job.thread || job.refersTo || id, "withdrawn");
    return { row: rowOf(id) };
  }
  if (isProvisional && (await retainRefusal(id, ch, result, true))) return { row: rowOf(id) };
  // Refused as the person sends it: nothing is made, and the card stays as it was, to try again. Only an already queued
  // send is retried in the background.
  if (onRefusal && isFinal && refusalText(result)) onRefusal(result);
  if (isNew && onRefusal && result.reason === "overCap" && result.retryAt && !receiptOf({ ch, id })) {
    if (isProvisional) forget(id);
    try {
      await job.transport.release?.(id);
    } catch {
      // A refused attempt is never replayed.
    }
    onRefusal(result);
    return { row: null };
  }
  if (c.sealed(ch) && !isReplacing && ["uncertain", "badFile", "idTooOld"].includes(result.reason)) {
    if (!isNew) {
      await keepFor(id, { manifest: job.manifest, files: job.files }, true);
      setItem(id, { text: job.text, ...mediaOf(job) });
    }
    holdRefusal({ id, ch }, result);
    return { row: rowOf(id) };
  }
  if (isFinal && isNew) {
    if (isProvisional) forget(id);
    onPermanentFailure?.(result);
    return { row: null };
  }
  // A refused edit ends the edit, not the instruction: back to it as it last went, the row as it was.
  const isTooLate = result.is === "taken" && !isNew;
  if (isTooLate || (isFinal && isReplacing)) {
    await restore(id, { back: job.back, went: job.before?.went });
    return { row: isTooLate ? "taken" : "refused" };
  }
  return null;
}

// Keeps the row and what may go again: the manifest always (as it went, for the next edit), the files to send them when
// the other side is back, or again with «Retry».
async function keepSent(job, result) {
  const { id, ch, was, before, manifest, files, attachment, isReplacing, revision } = job;
  const movedID = was && (await store.get(id))?.moved;
  if (movedID) {
    const { text, queueOnly, onRefusal } = job;
    return send({ id: movedID, channel: ch, text, attachment, queueOnly, onRefusal });
  }
  // Too old for the relay, or (an edit) no longer held there: failed, as expired.
  const isExpired = result.is === "gone";
  const row = rowFor(job, result, isExpired);
  if (was) setItem(id, Object.assign(row, { at: was.at || row.at, ch: was.ch || ch }));
  else if (job.isProvisional) setItem(id, row);
  else remember(row);
  if (isExpired && c.sealed(ch)) {
    markExpired(row);
    return sentList().find(kept => kept.id === id);
  }

  const went = result.is === "accepted" ? result.went || manifest : before?.went;
  // Two successive recordings can have the same name, MIME type and size. Remember the replacement independently of the
  // original immutable POST.
  const first = job.isUnanswered && before ? { ...(before.first || lastSent(before, was)), changed: "files" } : null;
  const back = isReplacing && waitsFor(result) ? job.back : null;
  await keepFor(id, { manifest, files, revision, went, first, back }, row.unsent || row.changed);
  return row;
}

function rowFor(job, result, isExpired) {
  const { ch, was, isNew, manifest, isReplacing, waitsForTime, option } = job;
  const isWaiting = waitsFor(result);
  const isRefused = isRefusedForGood(result);
  const hasNoRoom = result.capacity || (waitsForTime && was.capacity) || (isNew && !result.cap && atCapacity(manifest, ch));
  const keepsOffline = job.isUnanswered || job.isBehind;
  return {
    id: job.id,
    ch,
    diagnostic: job.diagnostic || undefined,
    counted: result.counted ?? was?.counted,
    editFailed: undefined,
    mediaError: isRefused && mediaProblem(result.code) ? result.code : undefined,
    tooLong: tooLong(result),
    refusedAs: refusedAs(result),
    capacity: hasNoRoom || undefined,
    text: job.text,
    at: Date.now(),
    ...mediaOf(job),
    kind: job.kind || undefined,
    refersTo: job.refersTo || undefined,
    retryOf: job.retryOf || undefined,
    inReplyTo: job.inReplyTo || undefined,
    thread: job.thread || undefined,
    answers: job.answers || undefined,
    option: option != null ? option : undefined,
    offline: keepsOffline ? !!was.offline : result.is === "unreachable" || !listening(ch),
    queuedDuringCut: was?.queuedDuringCut,
    rateLimited: waitsForTime ? was.rateLimited : undefined,
    unsent: (!isReplacing && isWaiting) || undefined,
    changed: isReplacing && isWaiting ? "files" : undefined,
    error: isRefused || isExpired || undefined,
    handed: was?.handed || !job.isHeld || undefined,
    notBefore: waitsForTime ? was.notBefore : result.retryAt || undefined,
    cap: waitsForTime ? was.cap : result.cap,
    expires: result.expires || was?.expires || undefined,
  };
}
