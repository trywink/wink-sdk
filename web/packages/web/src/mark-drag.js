// Dragging the mark or its bar. From any point of it: a button too, for past 8 it is a drag, not a tap.
import { composing, pending } from "./card.js";
import { dragTo, forgetDrag, settle } from "./dock-layout.js";
import { dock, stage } from "./dom.js";
import { cancelHold } from "./mark-hold.js";
import { closeMenu } from "./menu.js";
import { stopVoice, voice } from "./voice.js";

const SLACK = 8;
// How long after a drag its click can still come, in milliseconds.
const CLICK_TIME = 400;

let drag = null;
export let dragged = false;
let draggedAt = 0;

export function endDrag() {
  drag = null;
}

export function stopDragging() {
  endDrag();
  forgetDrag();
  showDragging(false);
}

function showDragging(isDragging) {
  dock.classList.toggle("dragging", isDragging);
  stage.classList.toggle("ghost", isDragging);
}

// The button pressed holds the pointer from the start (never drawn again, so crossing the middle, which only swaps
// classes, cannot drop it); its click still comes, and after a drag it is swallowed.
function press(event) {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  const grip = event.target.closest("button") || dock;
  // From its own place, and not where it is seen: Safari measures that from what the keyboard leaves in sight.
  const from = { x: parseFloat(dock.style.left), y: parseFloat(dock.style.top) };
  drag = { x: event.clientX, y: event.clientY, from, id: event.pointerId };
  dragged = false;
  try {
    grip.setPointerCapture(event.pointerId);
  } catch {
    // Gone.
  }
}

function move(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!dragged) {
    if (Math.hypot(dx, dy) < SLACK) return;
    cancelHold();
    dragged = true;
    closeMenu();
    dock.classList.remove("settle");
    showDragging(true);
  }
  dragTo({ x: drag.from.x + dx, y: drag.from.y + dy });
}

function drop() {
  if (dragged) {
    draggedAt = performance.now();
    settle();
  }
  endDrag();
  dragged = false;
  showDragging(false);
}

// A drag is never a tap on what it started on.
function swallowClick(event) {
  if (!draggedAt || performance.now() - draggedAt >= CLICK_TIME) return;
  event.stopPropagation();
  event.preventDefault();
  draggedAt = 0;
}

// A toolbar action cannot replace a voice note or implicitly send it.
function keepVoice(event) {
  const hasNote = composing && (pending?.kind === "voice" || pending?.voiceDur);
  if (!voice && !hasNote) return;
  event.stopImmediatePropagation();
  event.preventDefault();
  if (voice) stopVoice(true, true);
}

export function setUpDrag() {
  dock.addEventListener("pointerdown", press);
  dock.addEventListener("pointermove", move);
  dock.addEventListener("click", swallowClick, true);
  dock.addEventListener("click", keepVoice, true);
  dock.addEventListener("pointerup", drop);
  dock.addEventListener("pointercancel", drop);
}
