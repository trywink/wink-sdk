// How the open conversation looks: its header, what was said and its composer.
import { $, opt, replyCard, root, sayBox } from "./dom.js";
import { resolvable } from "./follow-ups.js";
import { icon, recordIcon } from "./icons.js";
import { countText } from "./limits.js";
import { sentList } from "./list.js";
import { forgetMarkdown } from "./markdown-view.js";
import { drawIn } from "./page-policy.js";
import { talkVoice } from "./panels.js";
import { recording, requestingScreen } from "./record.js";
import { mediaRejected } from "./refused.js";
import { face, handles } from "./render.js";
import { retrying } from "./retry.js";
import { cannotReply, lost } from "./signals.js";
import { draftOf, replying, sayNotes, sayingTo } from "./talk.js";
import { isStepping, stopStepping, withConversation } from "./talk-step.js";
import { L } from "./text.js";
import { talkHTML } from "./thread-view.js";
import { micOK, renderVoiceAction, voice } from "./voice.js";

const TITLE_SIZES = { largest: 19, smallest: 15 };

// The thread as it was last drawn.
export let drawnTalk = "";
let fittedTitle = "";

export function forgetDrawnTalk() {
  drawnTalk = "";
  forgetMarkdown();
}

export function redrawTalk() {
  forgetDrawnTalk();
  drawReply();
}

// `isMoving`: on its way to another conversation, which draws the thread itself.
export function renderReply(isMoving = false) {
  replyCard.classList.toggle("shown", !!replying);
  if (!replying) {
    stopStepping();
    return;
  }
  $(".replycard h2").textContent = L("Conversation");
  // In a follow-up's conversation the same empty circle before the title, to tick it from here.
  const tick = $(".replycard .head .fu");
  if (!tick.classList.contains("ticked")) tick.hidden = !resolvable(replying);
  renderPlace();
  if (!isMoving && !isStepping()) drawReply();
  renderSay();
}

// ‹ 3/7 ›: where it is among the tasks of the queue.
function renderPlace() {
  const tasks = withConversation();
  const index = tasks.findIndex(({ id, ch }) => id === replying.id && ch === replying.ch);
  const isListed = index >= 0;
  $(".replycard .nav").hidden = !isListed;
  // No ✕ where ‹ n/m › is: a tap outside or ‹ closes it.
  opt("close-reply").hidden = isListed;
  fitTitle();
  const count = $(".replycard .count");
  count.textContent = isListed ? `${index + 1}/${tasks.length}` : "";
  count.setAttribute("aria-label", isListed ? L("%lld of %lld", index + 1, tasks.length) : "");
  opt("back-reply").disabled = talkVoice(); // the ✕ stops the note
  opt("previous-reply").disabled = talkVoice() || index <= 0;
  opt("next-reply").disabled = talkVoice() || !isListed || index >= tasks.length - 1;
}

// The title gives way to the circle on a narrow phone: a little smaller, cut only below that.
function fitTitle() {
  const title = $(".replycard h2");
  const key = [replyCard.clientWidth, $(".replycard .head .fu").hidden, title.textContent].join("|");
  if (key === fittedTitle || !replyCard.clientWidth) return;
  fittedTitle = key;
  title.style.fontSize = "";
  const { largest, smallest } = TITLE_SIZES;
  for (let size = largest; size >= smallest && title.scrollWidth > title.clientWidth; size--) title.style.fontSize = size + "px";
}

// The composer: the field, the mic, the tools and «Send»; saying a voice note, the note big and only «Send».
export function renderSay() {
  const current = replying && sentList().find(({ id, ch }) => id === replying.id && ch === replying.ch);
  $(".replycard .composer").hidden = !!current?.closed || mediaRejected(current);
  const isSaying = talkVoice();
  const hasNote = !isSaying && !!replying && sayNotes.has(draftOf(replying)); // a note waiting takes the tools' place
  $(".tvoice .ask").textContent = isSaying && voice.capture.ending ? L("Saving recording…") : L("Voice note");
  $(".replycard .tfield").hidden = isSaying;
  $(".tvoice").hidden = !isSaying;
  renderTools(isSaying || hasNote);
  opt("talk-voice-preview").hidden = opt("talk-discard").hidden = !hasNote;
  opt("talk-discard").disabled = sayingTo(replying);

  const isLost = replying && lost(replying.ch) && cannotReply(replying.ch);
  opt("talk-send-help").hidden = isSaying || !isLost;
  opt("talk-send").hidden = isSaying || isLost;
  renderVoiceAction("talk-voice-send", isSaying, isLost);
  const isRetrying = retrying(replying);
  opt("talk-voice-send").disabled = isRetrying;
  const isTooLong = countText(sayBox, isSaying);
  const isEmpty = !hasNote && !sayBox.value.trim();
  opt("talk-voice").disabled = isTooLong;
  opt("talk-send").disabled = (replying && cannotReply(replying.ch)) || isTooLong || isRetrying || sayingTo(replying) || isEmpty;
}

function renderTools(areHidden) {
  for (const id of ["talk-capture", "talk-record", "talk-draw"]) opt(id).hidden = areHidden;
  const isRecording = !!recording || !!requestingScreen;
  opt("talk-voice").hidden = areHidden || isRecording || !micOK || !handles("voice", replying?.ch);
  const record = opt("talk-record");
  record.disabled = !!requestingScreen || !!recording?.ending;
  record.title = opt("record").title;
  record.setAttribute("aria-label", record.title);
  face(record, recording ? "stop" : "ring", recording ? icon("stop", 20) : recordIcon(20));
}

// The thread, drawn again only when it changed (keeping the place read, or the end when it was there).
export function drawReply() {
  const html = talkHTML(replying);
  const box = $(".talk");
  if (html === drawnTalk) return;
  const wasAtEnd = !drawnTalk || box.scrollTop + box.clientHeight >= box.scrollHeight - 24;
  const hadFocus = $(".tl").contains(root.activeElement);
  drawIn($(".tl"), html);
  drawnTalk = html;
  if (hadFocus) replyCard.focus({ preventScroll: true });
  if (wasAtEnd) box.scrollTop = box.scrollHeight;
}
