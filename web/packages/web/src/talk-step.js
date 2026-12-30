// ‹ 3/7 ›: from one conversation to the next. The arrows of a keyboard and a swipe on a touch screen go through them too.
import { $, opt, replyCard } from "./dom.js";
import { markResolved, queueView } from "./follow-ups.js";
import { icon } from "./icons.js";
import { drawIn } from "./page-policy.js";
import { placePanels, talkVoice } from "./panels.js";
import { draftOf, keepSay, openTalk, replying, resumeThreadAttachment, talkTo, threadAttachments } from "./talk.js";
import { drawReply, forgetDrawnTalk, renderReply } from "./talk-view.js";
import { prefersStill } from "./theme.js";
import { cancelVoiceRequest, voice } from "./voice.js";

const SWIPE = 48;

// The change under way, or none.
let stepping = null;
let swipe = null;

export const isStepping = () => !!stepping;

export function stopStepping() {
  stepping = null;
}

// The tasks of the queue, in its order: the follow-ups, then the rest in progress, then the rest done.
export function withConversation() {
  const { talk, working, done } = queueView();
  return talk.concat(working, done);
}

export function step(direction) {
  if (!replying || voice?.ended != null) return;
  const tasks = withConversation();
  const index = tasks.findIndex(({ id, ch }) => id === replying.id && ch === replying.ch);
  const next = tasks[index + direction];
  if (index < 0 || !next) return;
  cancelVoiceRequest();
  if (talkVoice()) return;
  keepSay();
  if (threadAttachments.has(draftOf(next))) {
    stopStepping();
    for (const animation of $(".replycard .talk").getAnimations()) animation.cancel();
    freeHeight();
    resumeThreadAttachment(next);
    return;
  }
  openTalk(next);
  forgetDrawnTalk();
  renderReply(true); // its composer, and what is written there
  slide(direction);
}

function freeHeight() {
  replyCard.classList.remove("resizing");
  replyCard.style.height = "";
}

// The old one out and the new one in.
function slide(direction) {
  const block = $(".replycard .talk");
  const token = (stepping = Symbol());
  const isStill = prefersStill();
  const away = side => ({ opacity: 0, transform: isStill ? "none" : `translateX(${side * 16}px)` });
  const inPlace = { opacity: 1, transform: "none" };
  for (const animation of block.getAnimations()) animation.cancel();
  const leaving = block.animate([inPlace, away(-direction)], { duration: 70, easing: "ease-in", fill: "forwards" });
  const enter = () => {
    if (token !== stepping) return;
    resizeTo(drawReply);
    placePanels();
    leaving.cancel();
    block.animate([away(direction), inPlace], { duration: 80, easing: "ease-out" });
    setTimeout(() => {
      if (token !== stepping) return;
      freeHeight();
      stopStepping();
    }, 140);
  };
  leaving.finished.then(enter, () => {});
}

// The card goes smoothly to its height (and, on the bar, its place): nothing jumps.
function resizeTo(draw) {
  const before = replyCard.offsetHeight;
  draw();
  replyCard.style.height = "";
  const after = replyCard.offsetHeight;
  replyCard.style.height = before + "px";
  void replyCard.offsetHeight;
  replyCard.classList.add("resizing");
  replyCard.style.height = after + "px";
}

// Ticked from inside: a brief ✓, then the next follow-up still pending (after this one, from the top again); with none
// left, the queue.
function tick({ currentTarget: circle }) {
  const task = replying;
  if (!task || circle.classList.contains("ticked")) return;
  const { talk } = queueView();
  const index = talk.findIndex(({ id, ch }) => id === task.id && ch === task.ch);
  const [next] = talk.slice(index + 1).concat(talk.slice(0, Math.max(0, index)));
  circle.classList.add("ticked");
  drawIn(circle, icon("check", 18, undefined, 2.5));
  const resolve = () => {
    circle.classList.remove("ticked");
    circle.replaceChildren();
    if (replying !== task) return; // moved on meanwhile
    markResolved(task);
    if (next) talkTo(next, { from: "queue" });
    else opt("back-reply").click();
  };
  setTimeout(resolve, prefersStill() ? 0 : 260);
}

function startSwipe({ pointerType, pointerId, target, clientX, clientY }) {
  const canSwipe = pointerType === "touch" && !target.closest("textarea, .opts, .composer");
  swipe = canSwipe ? { x: clientX, y: clientY, id: pointerId } : null;
}

function endSwipe({ pointerId, clientX, clientY }) {
  if (!swipe || pointerId !== swipe.id) return;
  const dx = clientX - swipe.x;
  const dy = clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > SWIPE && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
}

export function setUpTalkStep() {
  $(".replycard .head .fu").addEventListener("click", tick);
  opt("previous-reply").addEventListener("click", () => step(-1));
  opt("next-reply").addEventListener("click", () => step(1));
  replyCard.addEventListener("pointerdown", startSwipe);
  replyCard.addEventListener("pointerup", endSwipe);
  replyCard.addEventListener("pointercancel", () => {
    swipe = null;
  });
}
