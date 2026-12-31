// Conversations: a task's thread. The agent's entries (steps, notes, questions)
// come through the transport (receive({ entries })); the user's messages are instructions with kind "message" and the
// task's id as thread. Writing, a voice note, a capture or a recording from here go to that thread; the bar's own
// tools and the plain Chat start a new task.
import { compose, moveCardThread, showRefusal } from "./card.js";
import { afterSend } from "./card-submit.js";
import { keyboardLayout } from "./dock-layout.js";
import { $, opt, replyCard, root as overlay, sayBox } from "./dom.js";
import { clearDrawing, drawFrom, moveDrawing, ownsInk } from "./draw.js";
import { awaitedQuestion } from "./follow-ups.js";
import { closeInbox, openInbox } from "./inbox.js";
import { textLeft } from "./limits.js";
import { foldBar, openBar } from "./mark.js";
import { showNotice } from "./notice.js";
import { closePanels, hangFrom, placePanels, talkPosition, talkVoice } from "./panels.js";
import { recording } from "./record.js";
import { refusalText, refusedAs, refusedText } from "./refusals.js";
import { update } from "./render.js";
import { retrying } from "./retry.js";
import { send } from "./send.js";
import { canQueueReply, cannotReply } from "./signals.js";
import { refresh } from "./sync.js";
import { setUpTalkStep } from "./talk-step.js";
import { forgetDrawnTalk, renderSay } from "./talk-view.js";
import { groups } from "./tasks.js";
import { L } from "./text.js";
import { answered, entriesOf } from "./threads.js";
import { cancelVoiceRequest, startVoice, stopVoice, voice, voiceRequest } from "./voice.js";
import { withVoice } from "./voice-note.js";
import { pickCapture, pickZone } from "./zone.js";

// The task of the open conversation, and whether something of it is being sent.
export let replying = null;
const sendingReplies = new Map();
export const sayingTo = task => !!task && sendingReplies.has(draftOf(task));
export let seenQ = ""; // the question already shown
// What is written in each composer, and the options picked.
export const sayDrafts = Object.create(null);
export const picked = {};
export const draftOf = thread => thread.ch + "/" + thread.id;
export const threadAttachments = new Map();
// A voice note stopped in a conversation, waiting in its composer beside the words until «Send» or «Discard».
export const sayNotes = new Map();

export function resumeThreadAttachment(thread) {
  const key = draftOf(thread);
  const draft = threadAttachments.get(key);
  if (!draft) return false;
  threadAttachments.delete(key);
  compose(draft.attachment, { thread, words: draft.words });
  return true;
}

// The last question of a task that has no answer yet.
export const openQuestion = task => entriesOf(task).findLast(entry => entry.kind === "question" && !answered(task, entry)) ?? null;

// The tasks that ask something, the newest first.
export function asking() {
  const { working, done } = groups();
  return done.concat(working).filter(awaitedQuestion).reverse();
}

// Opening and closing.

export function openTalk(task) {
  replying = task;
  sayBox.value = sayDrafts[draftOf(task)] || "";
  fitSay();
}

export function leaveTalk() {
  replying = null;
}

export function talkTo(task, { from = null } = {}) {
  closePanels();
  if (resumeThreadAttachment(task)) return;
  replying = task;
  if (from === "queue") openInbox();
  else closeInbox();
  hangFrom("queue");
  openBar();
  const question = openQuestion(task);
  if (question) seenQ = question.id;
  forgetDrawnTalk();
  openTalk(task);
  update();
  refresh();
  readyToWrite();
}

// ‹ goes back to the Inbox and ✕ closes both; a voice note being said stops first, to be heard.
function leaveFor(destination) {
  cancelVoiceRequest();
  if (talkVoice()) {
    stopVoice(true, true);
    return;
  }
  keepSay();
  leaveTalk();
  destination();
  update();
}

function closeToMark() {
  closeInbox();
  foldBar();
}

// The composer.

export function keepSay() {
  if (replying) sayDrafts[draftOf(replying)] = sayBox.value;
}

// A task can change ID again during delivery. Move the draft at each committed change, including Inbox actions.
// Only fold the view that initiated the retry. A reopened composer and its microphone follow the new ID in place.
export function moveTaskDraft(task, replacement, origin) {
  const from = draftOf(task);
  const to = draftOf(replacement);
  if (task.ch !== replacement.ch || from === to) return;
  moveDrawing(task, replacement);
  moveCardThread(task, replacement);
  if (replying && draftOf(replying) === from) {
    if (replying === origin && !talkVoice() && !voiceRequest && !sayingTo(replying)) afterSend();
    else {
      keepSay();
      replying = replacement;
    }
  }
  // A 409 can renew the parent while a queued reply is still being written to storage.
  const pending = sendingReplies.get(from);
  if (pending) {
    pending.thread = replacement;
    sendingReplies.delete(from);
    sendingReplies.set(to, pending);
  }
  if (sayDrafts[from] && !sayDrafts[to]) {
    sayDrafts[to] = sayDrafts[from];
    delete sayDrafts[from];
  }
  if (sayNotes.has(from) && !sayNotes.has(to)) {
    sayNotes.set(to, sayNotes.get(from));
    sayNotes.delete(from);
  }
  if (threadAttachments.has(from) && !threadAttachments.has(to)) {
    threadAttachments.set(to, { ...threadAttachments.get(from), thread: replacement });
    threadAttachments.delete(from);
  }
  for (const take of [voiceRequest, voice]) {
    if (take?.thread && draftOf(take.thread) === from) take.thread = replacement;
  }
}

function fitSay() {
  sayBox.style.height = "auto";
  sayBox.style.height = Math.max(48, sayBox.scrollHeight + 2) + "px";
}

// Ready to write in, except where that would bring up the screen's keyboard over what there is to read: there it waits for a
// tap on the field.
export function readyToWrite() {
  if (!matchMedia("(pointer: coarse)").matches || overlay.activeElement === sayBox) sayHere();
  else if (!talkVoice()) replyCard.focus({ preventScroll: true });
}

export function sayHere() {
  if (talkVoice()) return;
  try {
    sayBox.focus({ preventScroll: true });
  } catch {
    sayBox.focus();
  }
  const end = sayBox.value.length;
  sayBox.setSelectionRange(end, end);
}

// Capture, Record screen and Draw from here fold the overlay as usual; the card they open says «In: <task>».
function useTool(kind) {
  const task = replying;
  if (!task || talkVoice() || !ownsInk(task)) return;
  keepSay();
  if (kind === "capture") pickCapture(task);
  else if (kind === "record") pickZone(task);
  else {
    drawFrom(task);
    foldBar();
    sayBox.blur();
    closePanels();
    update(); // no keyboard left up to draw over
  }
}

function discardDraft() {
  if (!replying || sayingTo(replying) || talkVoice()) return;
  if (ownsInk(replying)) clearDrawing();
  sayNotes.delete(draftOf(replying));
  sayDrafts[draftOf(replying)] = "";
  openTalk(replying);
  update();
  readyToWrite();
}

// Sending.

// Sent from the conversation, it stays open (the exception to folding), the field focused; the strokes go and Draw
// turns off, as after any send. The field empties without waiting for the answer: what is typed until then is of the
// next message. Writing answers an open question too.
// `typed`: the words are those of its composer. Resolves to whether it went.
export async function say({ root = replying, words = null, typed = words == null, attachment = null, answers, option = null } = {}) {
  if (!root || sayingTo(root) || retrying(root) || cannotReply(root.ch)) return false;
  const key = draftOf(root);
  const written = words ?? wordsWritten(root, typed);
  if (textLeft(written) < 0 && words == null) return false;
  const text = words ?? written.trim();
  const note = typed && !attachment ? sayNotes.get(key) : null;
  const sentAttachment = note ? withVoice(null, note) : attachment;
  if (!text && !sentAttachment) return false;
  const answeredID = answers === undefined ? (openQuestion(root)?.id ?? null) : answers;

  const pending = { thread: root };
  const onRefusal = refusal => {
    if (replying !== pending.thread) return;
    if (note) sayNotes.delete(draftOf(pending.thread)); // the card has it now
    compose(sentAttachment, { thread: pending.thread, words: text });
    showRefusal(refusal);
    update();
  };
  // Refused for good with no card to say it in: said over the field, where the words stay.
  const onPermanentFailure = refusal => {
    const isInCard = sentAttachment && refusalText(refusal);
    if (replying === pending.thread && !isInCard) showNotice(refusalText(refusal) || refusedText(refusedAs(refusal)));
  };
  let sent;
  sendingReplies.set(key, pending);
  try {
    if (typed) write(root, "");
    renderSay();
    if (typed && written && replying === root) sayHere();
    sent = await send({
      channel: root.ch,
      queueOnly: canQueueReply(root.ch),
      text,
      attachment: sentAttachment,
      kind: "message",
      thread: root.id,
      answers: answeredID,
      option,
      onRefusal: sentAttachment ? onRefusal : undefined,
      onPermanentFailure,
    });
  } finally {
    const current = draftOf(pending.thread);
    sendingReplies.delete(current);
    const isOpen = replying && draftOf(replying) === current;
    if (sent) {
      if (note && sayNotes.get(current) === note) sayNotes.delete(current);
    } else if (typed) {
      // Refused or storage failed: restore the words before anything typed in the meantime.
      const target = isOpen ? replying : pending.thread;
      write(target, [written, wordsWritten(target, true)].filter(Boolean).join(" "));
    }
    if (isOpen && (!sent || replying !== root)) renderSay();
  }
  if (sent && replying === root) endSaying(root);
  return !!sent;
}

function wordsWritten(root, isTyped) {
  if (!isTyped) return "";
  return replying === root ? sayBox.value : sayDrafts[draftOf(root)] || "";
}

function write(root, words) {
  sayDrafts[draftOf(root)] = words;
  if (replying !== root) return;
  sayBox.value = words;
  fitSay();
}

function endSaying(root) {
  afterSend({ fold: false, thread: root });
  if (replying === root) {
    readyToWrite();
    requestAnimationFrame(() => {
      const box = $(".talk");
      box.scrollTop = box.scrollHeight;
    });
  }
  refresh();
}

export function setUpTalk() {
  setUpTalkStep();
  opt("back-reply").addEventListener("click", () => leaveFor(openInbox));
  opt("close-reply").addEventListener("click", () => leaveFor(closeToMark));
  setUpSayBox();
  opt("talk-send").addEventListener("click", () => say());
  opt("talk-discard").addEventListener("click", discardDraft);
  opt("talk-voice").addEventListener("click", () => startVoice("talk"));
  opt("talk-voice-send").addEventListener("click", () => stopVoice(true, cannotReply(voice?.channel)));
  opt("talk-capture").addEventListener("click", () => useTool("capture"));
  opt("talk-record").addEventListener("click", () => (recording ? recording.stop() : useTool("record")));
  opt("talk-draw").addEventListener("click", () => useTool("draw"));
}

function setUpSayBox() {
  $(".hide-keyboard").setAttribute("aria-label", L("Hide keyboard"));
  $(".hide-keyboard").onpointerdown = event => event.preventDefault();
  $(".hide-keyboard").onclick = () => sayBox.blur();
  sayBox.addEventListener("focus", keyboardLayout);
  sayBox.addEventListener("blur", keyboardLayout);
  sayBox.placeholder = L("Write a message");
  sayBox.addEventListener("input", () => {
    const position = talkPosition();
    fitSay();
    keepSay();
    renderSay();
    placePanels(position);
  });
  sayBox.addEventListener("keydown", event => {
    if (event.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    say();
  });
}
