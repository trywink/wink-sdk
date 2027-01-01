// «Send» in the card: a new instruction, a message in a conversation, or an edit.
import { arrived, stillArriving } from "./capture.js";
import {
  answering,
  attachToCard,
  cardBlocked,
  cardSession,
  composing,
  editing,
  finishComposing,
  inThread,
  leaving,
  park,
  pending,
  saveDraft,
  sending,
  setSending,
  showRefusal,
  stopLeaving,
} from "./card.js";
import { c } from "./config.js";
import { text } from "./dom.js";
import { clearDrawing, ownsInk } from "./draw.js";
import { editOne } from "./edit.js";
import { flushUnsent } from "./flush.js";
import { holdBack, holdFirst, inTurn } from "./kept.js";
import { textLeft } from "./limits.js";
import { sentList, setItem } from "./list.js";
import { cardVoice, foldAll } from "./panels.js";
import { render, update } from "./render.js";
import { send } from "./send.js";
import { cannotReply, unavailable } from "./signals.js";
import { store } from "./store.js";
import { refresh } from "./sync.js";
import { draftOf, openQuestion, sayDrafts, talkTo, threadAttachments } from "./talk.js";
import { cancelVoiceRequest } from "./voice.js";
import { keepingVoice, withVoice } from "./voice-note.js";
import { sendNow } from "./waiting.js";

// Sends what the card has. `note`: a voice note of its own, with the words, the files and the thread it goes with.
export async function submit(note = null) {
  if (!composing || sending || cardBlocked() || cardVoice()) return;
  const thread = note?.thread ?? inThread;
  if (thread ? cannotReply(thread.ch) : unavailable(cardSession.channel)) return;
  cancelVoiceRequest();
  const session = cardSession;
  const draft = note ? note.words : text.value;
  if (textLeft(draft) < 0) return;
  const written = draft.trim();
  const source = note || { pending, thread: inThread, answering };
  if (stillArriving(source.pending)) {
    setSending(true);
    render();
    saveDraft(true); // the page can go away meanwhile
    await arrived(source.pending);
    if (cardSession !== session) return;
  }
  if (editing) {
    await submitEdit(session, written, isSaved => endStaged(session, isSaved));
    return;
  }
  // The voice note goes with the text and the capture, if any.
  const attachment = note ? withVoice(note.pending, note) : pending;
  await submitNew(session, { written, attachment, note, source });
}

async function submitNew(session, { written, attachment, note, source }) {
  const { channel } = session;
  const { thread } = source;
  setSending(true);
  render();
  // For a task's thread: a message, answering its open question.
  const question = thread && openQuestion(thread);
  const place = thread
    ? { thread: thread.id, kind: "message", answers: question ? question.id : null }
    : { inReplyTo: source.answering?.id ?? null };
  const onRefusal = refusal => {
    if (cardSession !== session) return;
    showRefusal(refusal);
    if (!note) return;
    attachToCard(attachment);
    saveDraft(true);
  };
  // Hand a new sealed task to the durable outbox. Only local persistence belongs to this editor session. Network
  // replies update the Inbox.
  const isQueued = c.sealed(channel);
  const sent = await send({ channel, text: written, attachment, ...place, onRefusal, queueOnly: isQueued });
  if (isQueued) {
    if (sent && thread && cardSession === session && !session.drawingKey) forgetThreadDraft(thread);
    await endStaged(session, sent);
    return;
  }
  if (cardSession !== session) return;
  setSending(false);
  // Refused, the card stays as it was, to try again — set aside if it went because it was left for something else.
  if (!sent) {
    if (stopLeaving()) park();
    update();
    return;
  }
  // Gone as it was left (Queue, Draw, hidden…): what was opened instead stays open.
  const wasLeft = leaving;
  finishComposing();
  if (thread && !wasLeft) {
    // Sent from a conversation's tool: back in it.
    afterSend({ fold: false, thread });
    talkTo(thread);
  } else afterSend({ fold: !wasLeft, thread });
  refresh(); // no note beside the mark: its badge says it waits
}

// Sends an edit of one still waiting: changed in place; once the agent has it, a correction goes after it.
async function submitEdit(session, written, staged) {
  // As its row is now: it may have gone since the card opened, and under another id.
  const opened = editing;
  const current = () =>
    sentList().find(row => row.ch === opened.ch && (row.id === opened.id || row.previousIDs?.includes(opened.id))) || opened;
  setSending(true);
  render();
  const replacement = pending;
  const attachment = replacement && (await keepingVoice(replacement, current()));
  if (replacement && !attachment) {
    if (cardSession !== session) return;
    setSending(false);
    showRefusal({ code: "invalid_media" });
    if (stopLeaving()) park();
    update();
    return;
  }
  if (attachment) await submitNewFiles(session, current(), { written, attachment, staged });
  else await submitNewText(session, current, { written, staged });
}

// A new capture or recording replaces the one it had: the whole of it again under its id while it waits.
async function submitNewFiles(session, item, { written, attachment, staged }) {
  const { channel } = session;
  const change = { channel, text: written, attachment };
  if (c.sealed(channel)) {
    await staged(await send({ ...change, id: item.id, queueOnly: true }));
    return;
  }
  const onRefusal = refusal => {
    if (cardSession === session) showRefusal(refusal);
  };
  let sent = await send({ ...change, id: item.id, onRefusal });
  if (cardSession !== session) return;
  if (sent === "taken") sent = await send({ ...change, kind: "correction", refersTo: item.id, onRefusal });
  if (cardSession !== session) return;
  setSending(false);
  if (!sent || sent === "refused") {
    update();
    return;
  }
  finishComposing();
  afterSend();
  await refresh();
}

// The text is changed here first, as the iOS SDK's outbox: what goes is built from what is kept.
async function submitNewText(session, current, { written, staged }) {
  const { channel } = session;
  const { item, kept } = await keepNewText(current().id, current, written);
  if (kept && c.sealed(channel)) {
    await staged(true);
    return;
  }
  if (cardSession !== session) return;
  // No answer yet: what was handed goes first, and the change after it.
  if (item.unsent) {
    setSending(false);
    finishComposing();
    await sendNow(item);
    return;
  }
  const result = kept ? await editOne({ ...item, text: written }, "text") : "taken";
  if (cardSession !== session) return;
  setSending(false);
  if (result === "refused") {
    update();
    return;
  }
  finishComposing();
  const needsCorrection = result === "taken" && !kept;
  if (!needsCorrection || (await send({ channel, text: written, kind: "correction", refersTo: item.id }))) afterSend();
  await refresh();
}

// Gives the row as it was when its text changed, and what is kept of it.
function keepNewText(id, current, written) {
  return inTurn(id, async () => {
    const kept = await store.get(id);
    // It has another id now.
    if (kept?.moved || (!kept && current().id !== id)) return keepNewText(kept?.moved || current().id, current, written);
    // Another tab may have written of it what this one does not see yet: what is kept says whether it went.
    const item = { ...current(), id };
    if (kept?.went) item.unsent = undefined;
    setItem(id, { text: written, unsent: item.unsent });
    if (kept) {
      holdFirst(kept, item);
      holdBack(kept, item);
      kept.manifest.text = written;
      await store.put(id, kept);
      if (c.sealed(item.ch) && !item.unsent) setItem(id, { changed: item.changed === "files" ? "files" : "text" });
    }
    return { item, kept };
  });
}

// Closes only the editor that handed this work to the outbox. Its network response belongs to the Inbox, never to the
// next composer.
async function endStaged(session, isSaved) {
  if (cardSession === session) {
    if (!isSaved) {
      setSending(false);
      update();
      return;
    }
    const folds = composing && !leaving;
    const thread = inThread;
    finishComposing();
    if (folds) afterSend({ thread });
  }
  if (isSaved) await flushUnsent();
}

export function forgetThreadDraft(thread) {
  const key = draftOf(thread);
  delete sayDrafts[key];
  threadAttachments.delete(key);
}

// Whatever was sent (the card, a voice note, a reply, an edit, the queue's «Send» or «Retry»), every stroke goes from
// the page, Draw is off and the overlay ends folded into its mark, panels and all. Refused, it stays as it was.
export function afterSend({ fold = true, thread = null } = {}) {
  if (ownsInk(thread)) clearDrawing();
  if (fold) foldAll();
  else update();
}
