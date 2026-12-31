// The card: «New instruction» («Capture ready» after a capture, «Recording ready» after a recording, «Edit
// instruction» for one still to send), what is attached, what to do, and «Send» (just that).
import { captureArea } from "./capture.js";
import { forgetThreadDraft, submit } from "./card-submit.js";
import { c } from "./config.js";
import { opt, text } from "./dom.js";
import { clearDrawing, drawFor, drawFrom, ownsInk, rememberThread, stopDrawing, strokes } from "./draw.js";
import { drawings, forgetDrawing, loadDrawings, saveDrawing } from "./drawing-drafts.js";
import { closeInbox } from "./inbox.js";
import { sentList } from "./list.js";
import { foldBar, openBar } from "./mark.js";
import { anchor, attached, cardVoice, closePanels, hangFrom, placePanels, talkVoice } from "./panels.js";
import { cancelScreenRequest, recording, requestingScreen } from "./record.js";
import { refusalText } from "./refusals.js";
import { render, update } from "./render.js";
import { store } from "./store.js";
import { draftOf, leaveTalk, replying, resumeThreadAttachment, sayDrafts, sayNotes, talkTo, threadAttachments } from "./talk.js";
import { hiddenNow } from "./visibility.js";
import { cancelVoiceRequest, leaveNote, startVoice, stopVoice, voice } from "./voice.js";
import { noteOf, voiceFileOf, withVoice } from "./voice-note.js";
import { due } from "./waiting.js";

export let composing = false;
export let pending = null;
export let editing = null;
export let answering = null;
export let sending = false;

export let parked = false; // set aside, with what it has

// The conversation the card writes in (inThread), and the card set aside meanwhile (stash).
export let inThread = null;
export let stash = null;

let hiddenRecording = null;

// A card owns its channel through permissions, recorder finalization and
// pending network responses. Opening another card creates a new owner.
export let cardSession;

export let cardLimit = null;

export const cardBlocked = () => cardLimit && (cardLimit.error || !due(cardLimit));

export function showRefusal(refusal) {
  cardLimit = { cap: refusal.cap, notBefore: refusal.retryAt, error: refusalText(refusal) };
}

// `from`: the bar button it hangs from ("chat", or "queue" for what comes from the queue); none, the bar folds.
export function compose(
  attachment,
  {
    item = null,
    answer = null,
    drawingKey,
    words,
    from = null,
    thread = null,
    channel = thread?.ch ?? item?.ch ?? answer?.ch ?? c.channel(),
  } = {},
) {
  cancelVoiceRequest();
  cancelScreenRequest();
  if (talkVoice()) return stopVoice(true, true);
  else if (voice) stopVoice(false);
  // A thread or queue edit borrows the card without replacing its parked draft.
  if ((thread || item || drawingKey) && parked) stash = { words: text.value, pending, answering, cardSession, cardLimit };
  cardSession = { channel, drawingKey };
  rememberThread(null);
  leaving = false;
  sending = false;
  cardLimit = null;
  // A capture for a conversation takes along the note waiting in its composer.
  const note = thread && !drawingKey && attachment && !voiceFileOf(attachment) && sayNotes.get(draftOf(thread));
  if (note) {
    attachment = withVoice(attachment, note);
    sayNotes.delete(draftOf(thread));
  }
  inThread = thread;
  if (from) openBar();
  else foldBar();
  closeInbox();
  leaveTalk();
  hangFrom(from);
  parked = false;
  pending = attachment;
  editing = item;
  answering = answer;
  text.value = words ?? item?.text ?? "";
  composing = true;
  update();
  placePanels();
  saveDraft(true);
  typeHere();
}

// The card opens ready to type: the field focused, the caret at the end — in the same tap, so a
// phone's keyboard comes up too (where a recording ends by itself, after the tap, iOS Safari keeps it down).
export function typeHere() {
  try {
    text.focus({ preventScroll: true });
  } catch {
    text.focus();
  }
  const end = text.value.length;
  text.setSelectionRange(end, end);
}

// Another channel: nothing of the card goes with it.
export function dropCard(channel) {
  if (isDrawingCard()) keepDrawing(true);
  clearDrawing();
  text.blur();
  text.value = "";
  composing = parked = sending = leaving = false;
  pending = editing = answering = inThread = stash = cardLimit = null;
  cardSession = { channel };
}

export function finishComposing() {
  if (cardSession.drawingKey) forgetDrawing(cardSession.drawingKey);
  cancelVoiceRequest();
  cardSession = { channel: cardSession.channel };
  sending = false;
  cardLimit = null;
  if (cardVoice()) stopVoice(false);
  const borrowed = inThread || editing || stash;
  composing = false;
  parked = false;
  leaving = false;
  pending = null;
  editing = null;
  answering = null;
  text.blur();
  if (borrowed) {
    inThread = null;
    if (stash) {
      cardLimit = stash.cardLimit;
      cardSession = stash.cardSession;
      text.value = stash.words;
      pending = stash.pending;
      answering = stash.answering;
      parked = true;
      stash = null;
    }
    return update();
  }
  saveDraft(true);
  update();
}

// ✕, and Escape on an edit or on a card for a task's thread: that one goes back to its conversation, its words and
// its voice note to the composer. A note being said stops first, to be heard, and the card stays. A new instruction
// with a voice note, stopped, is set aside with all it has until Chat opens again.
export function backOut() {
  if (voice && voice.ended == null) return stopVoice(true, true);
  if (isDrawingCard()) {
    if (sending || voice) return;
    const thread = inThread;
    const resumeInk = strokes.length && ownsInk(thread) && !recording;
    text.value = "";
    finishComposing();
    if (resumeInk) {
      foldBar();
      drawFrom(thread);
      update();
    } else if (thread) talkTo(thread);
    return;
  }
  const noted = voice ? voice.ended != null && voice.review : pending?.kind === "voice" || pending?.voiceDur;
  if (noted && !inThread && !editing) {
    park();
    return update();
  }
  const into = inThread;
  const words = text.value;
  const note = into && noteOf(pending);
  if (into && noted && voice) leaveNote(); // still being saved: it goes to the composer too
  finishComposing();
  if (note) sayNotes.set(draftOf(into), note);
  if (into) {
    sayDrafts[draftOf(into)] = words;
    talkTo(into);
  }
}

// A card closed by its bar button (or for the other panel, or by «Close») is set aside with what it has, to come
// back with Chat; «Discard» throws it away, and so does its ✕ without a voice note. An edit is just closed (the
// instruction keeps its text).
// Parking stops the microphone for review. Only an explicit Send transmits the note.
export let leaving = false;

export const isDrawingCard = () => composing && !editing && !!(pending?.annotated || cardSession.drawingKey);

export function moveCardThread(task, replacement) {
  if (inThread && draftOf(inThread) === draftOf(task)) {
    inThread = replacement;
    if (isDrawingCard()) keepDrawing(false);
  }
}

function keepDrawing(archived) {
  const { channel, drawingKey: key } = cardSession;
  cardSession.drawingKey = saveDrawing({ key, channel, pending, words: text.value, thread: inThread, answer: answering }, archived);
}

// A page capture has exactly one view and one strokes.svg. Keep the previous
// picture or recording separately before starting another message.
export function putAwayMedia(thread, includeMovie = true) {
  if (!includeMovie && pending?.kind === "video") return;
  if (!(composing || parked) || editing || inThread !== thread || !["capture", "video"].includes(pending?.kind)) return;
  archiveMedia();
  if (ownsInk(thread)) clearDrawing();
  rememberThread(thread);
}

function archiveMedia() {
  keepDrawing(true);
  delete cardSession.drawingKey;
  text.value = "";
  finishComposing();
}

export function resumeDrawing(key) {
  if (strokes.length || voice || recording || requestingScreen || sending) return;
  const draft = drawings().find(item => item.key === key);
  if (!draft) return;
  const current = item =>
    item && (sentList().find(row => row.ch === item.ch && (row.id === item.id || row.previousIDs?.includes(item.id))) || item);
  stopDrawing();
  compose(draft.pending, {
    drawingKey: key,
    words: draft.words,
    thread: current(draft.thread),
    answer: current(draft.answer),
    from: "chat",
  });
}

export function park() {
  cancelVoiceRequest();
  if (!composing || leaving) return;
  if (cardVoice()) {
    leaving = true;
    stopVoice(true, true);
    return;
  }
  if (editing) return finishComposing();
  if (isDrawingCard()) {
    if (!sending) putAwayMedia(inThread);
    return;
  }
  if (inThread) {
    const key = draftOf(inThread);
    if (pending) threadAttachments.set(key, { thread: inThread, attachment: pending, words: text.value });
    else sayDrafts[key] = text.value;
    return finishComposing();
  }
  composing = false;
  text.blur();
  parked = !!(pending || text.value.trim());
  if (!parked) {
    pending = null;
    editing = null;
    answering = null;
    saveDraft(true);
  }
}

export function stopLeaving() {
  const was = leaving;
  leaving = false;
  return was;
}

export function setSending(isSending) {
  sending = isSending;
}

export function attachToCard(attachment) {
  pending = attachment;
}

// What was recorded while Wink was hidden: its card opens when it is shown again.
export function keepHidden(attachment, options) {
  hiddenRecording = { attachment, options };
}

export function resume() {
  composing = true;
  parked = false;
  hangFrom("chat");
  openBar();
  update();
  placePanels();
  saveDraft(true);
  typeHere();
}

// The card's draft — what is written, and the capture or recording waiting in it — is kept in this browser until
// sent or discarded: after a reload the card opens again with it.
export function draftKeys(ch) {
  const scope = c.sealed(ch) ? ":" + ch : "";
  return ["draft" + scope, "draft-text" + scope];
}

export let draftTimer = 0;

export function saveDraft(whole) {
  if (isDrawingCard()) {
    if (!inThread && !stash && !cardSession.drawingKey) {
      clearTimeout(draftTimer);
      for (const key of draftKeys(cardSession.channel)) store.del(key);
    }
    keepDrawing(false);
    return;
  }
  if (inThread || editing) return; // Keep any pending write of the parked draft.
  const [DRAFT, DRAFT_TEXT] = draftKeys(cardSession.channel);
  clearTimeout(draftTimer);
  if (!composing) {
    store.del(DRAFT);
    store.del(DRAFT_TEXT);
    return;
  }
  // A reload can abort an idle IndexedDB transaction. Commit the words before copying the attachment.
  const words = text.value;
  if (whole || pending) store.put(DRAFT_TEXT, words, true);
  else draftTimer = setTimeout(() => store.put(DRAFT_TEXT, words), 400);
  if (whole) store.put(DRAFT, { pending, answering: answering ? answering.id : null }, true);
}

export async function restoreDraft() {
  const session = cardSession;
  const [DRAFT, DRAFT_TEXT] = draftKeys(session.channel);
  const [draft, words] = await Promise.all([store.get(DRAFT), store.get(DRAFT_TEXT), loadDrawings()]);
  const isSameCard = cardSession === session && c.channel() === session.channel;
  const isBusy = composing || recording || requestingScreen;
  const hasDraft = draft?.pending || (typeof words === "string" && words.trim());
  if (!isSameCard || isBusy || strokes.length) return;
  if (!hasDraft) {
    const active = drawings().find(item => !item.archived);
    if (active && !hiddenNow) resumeDrawing(active.key);
    return;
  }
  const answer = (draft?.answering && sentList().find(x => x.id === draft.answering)) || null;
  if (hiddenNow) {
    pending = draft?.pending || null;
    answering = answer;
    text.value = typeof words === "string" ? words : "";
    parked = true;
    return update();
  }
  compose(draft?.pending || null, { answer, words: typeof words === "string" ? words : "", from: "chat" });
}

// A stopped recording keeps the destination selected before permission
// was requested. A hidden thread or edit returns with Chat on this page.
export function attach(attachment, { thread, edit, channel }) {
  if (thread || edit) {
    const options = thread ? { thread, words: sayDrafts[draftOf(thread)] || "", channel } : { ...edit, channel };
    if (thread) sayDrafts[draftOf(thread)] = "";
    if (hiddenNow) return keepHidden(attachment, options);
    return compose(attachment, options);
  }
  const carry = (composing || parked) && !editing && !inThread && cardSession.channel === channel;
  const options = { channel, words: carry ? text.value : "", answer: carry ? answering : null };
  if (hiddenNow) {
    cardSession = { channel };
    const [DRAFT, DRAFT_TEXT] = draftKeys(channel);
    text.value = options.words;
    answering = options.answer;
    pending = attachment;
    editing = null;
    composing = false;
    parked = true;
    store.put(DRAFT, { pending, answering: answering?.id ?? null });
    store.put(DRAFT_TEXT, text.value);
    return update();
  }
  compose(attachment, { ...options, from: composing && attached() ? anchor : null });
}

export function setUpCard() {
  cardSession = { channel: c.channel() };
  opt("chat").addEventListener("click", () => {
    if (hiddenRecording && hiddenRecording.options.channel === c.channel() && !composing && !voice) {
      const { attachment, options } = hiddenRecording;
      hiddenRecording = null;
      return compose(attachment, options);
    }
    if (sending) return;
    if (cardVoice() && composing) return stopVoice(true, true);
    if (composing && anchor === "chat") {
      park();
      return update();
    } // its button again: set aside
    if (voice) return;
    if (!recording && strokes.length) {
      if (!ownsInk(replying ?? inThread ?? drawFor)) return;
      const owner = drawFor;
      closePanels();
      if (parked && !owner && pending?.kind === "video") archiveMedia();
      return captureArea(null, owner);
    }
    const owner = drawFor;
    if (!recording) stopDrawing();
    closePanels();
    if (owner && !recording) return talkTo(owner);
    const draft = [...threadAttachments.values()].reverse().find(({ thread }) => thread.ch === c.channel());
    if (draft) return resumeThreadAttachment(draft.thread);
    if (parked) return resume(); // set aside: back as it was
    compose(null, { from: "chat" });
  });
  opt("discard").addEventListener("click", () => {
    if (!composing || editing || sending) return;
    const into = inThread;
    if (into && !isDrawingCard()) forgetThreadDraft(into);
    if (ownsInk(into)) clearDrawing();
    text.value = "";
    finishComposing();
    if (into) talkTo(into);
  });
  opt("close-card").addEventListener("click", backOut);
  // CSS reserves five lines, or a single line above a compact keyboard.
  text.addEventListener("input", () => {
    render();
    saveDraft(false);
  });
  text.addEventListener("keydown", event => {
    const isSend = event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing;
    if (isSend && !opt("send").disabled) {
      event.preventDefault();
      submit();
    }
  });
  opt("send").addEventListener("click", () => submit());
  opt("voice").addEventListener("click", () => {
    if (voice) return stopVoice(true, true);
    startVoice();
  });
}
