// Escape and the arrows, wherever the focus is.
import { backOut, composing, editing, inThread, leaving, sending } from "./card.js";
import { connections } from "./connections.js";
import { settle } from "./discard.js";
import { bar, mark, root, sayBox } from "./dom.js";
import { closeInbox, showingQueue } from "./inbox.js";
import { foldBar, open } from "./mark.js";
import { closeMenu, menuFor } from "./menu.js";
import { foldAll, talkVoice } from "./panels.js";
import { escapeScreenRequest, recording, requestingScreen } from "./record.js";
import { update } from "./render.js";
import { keepSay, leaveTalk, replying } from "./talk.js";
import { step } from "./talk-step.js";
import { closeViewer, viewing } from "./viewer.js";
import { hiddenNow } from "./visibility.js";
import { cancelVoiceRequest, stopVoice, voice } from "./voice.js";
import { cancelZone, picking } from "./zone.js";

const ARROWS = { ArrowLeft: -1, ArrowRight: 1 };

const hasModifier = ({ altKey, metaKey, ctrlKey, shiftKey }) => altKey || metaKey || ctrlKey || shiftKey;

const isEditable = element => !!element && (element.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));

function press(event) {
  if (hiddenNow || connections.open) return;
  const isEscape = event.key === "Escape";
  // A question first, then the viewer.
  if (settle || viewing) {
    if (!isEscape) return;
    event.preventDefault();
    if (settle) settle(false);
    else closeViewer();
    return;
  }
  const canStep = replying && !composing && !hasModifier(event);
  if (ARROWS[event.key] && canStep) stepWith(event);
  else if (isEscape) closeFront();
}

// The composer, focused on open, gives the arrows up while nothing is written in it: then they move the caret.
function stepWith(event) {
  const [target] = event.composedPath();
  const isEmptyComposer = target === sayBox && !sayBox.value;
  if (isEditable(target) && !isEmptyComposer) return;
  if (isEmptyComposer) event.preventDefault();
  step(ARROWS[event.key]);
}

// Closes what is in front, one thing at a time.
function closeFront() {
  if (menuFor) closeMenu();
  else if (requestingScreen) escapeScreenRequest();
  else if (picking()) cancelZone();
  else if (composing && !leaving) closeCard();
  else if (replying) closeTalk();
  else if (showingQueue) {
    closeInbox();
    update();
  } else if (open && !recording) closeBar();
}

// A note being said stops, to be heard. A new card's words and what goes with them wait for Chat, as after a tap outside; an
// edit or a card for a conversation closes as with its ✕.
function closeCard() {
  if (voice && voice.ended == null) stopVoice(true, true);
  else if (editing || inThread || sending || voice) backOut();
  else foldAll();
}

// As its ✕.
function closeTalk() {
  cancelVoiceRequest();
  if (talkVoice()) {
    stopVoice(true, true);
    return;
  }
  keepSay();
  leaveTalk();
  update();
}

// Draw stays as it is: only a send or «Erase strokes» turn it off.
function closeBar() {
  const hadFocus = bar.contains(root.activeElement);
  foldBar();
  update();
  if (hadFocus) mark.focus({ preventScroll: true });
}

export function setUpKeys() {
  addEventListener("keydown", press);
}
