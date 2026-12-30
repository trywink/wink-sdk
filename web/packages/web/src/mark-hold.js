// Held, or with the other button, the mark opens Connections.
import { openConnections } from "./connections.js";
import { mark } from "./dom.js";
import { open } from "./mark.js";
import { endDrag } from "./mark-drag.js";

const HOLD = 500;

// The press of the mark under way, until it is a hold or a tap.
export let markPress = null;
let timer;
// Whether the last press was a hold: the click that follows it is not a tap.
let wasHeld = false;

export function endPress(byHold) {
  wasHeld = byHold;
  endDrag();
}

export function cancelHold() {
  clearTimeout(timer);
  markPress = null;
}

// Whether the click that comes now is the end of a hold. Asked once.
export function takeHold() {
  const isHold = wasHeld;
  wasHeld = false;
  return isHold;
}

function startPress(event) {
  wasHeld = false;
  cancelHold();
  if (!event.isPrimary || event.button !== 0 || open) return;
  markPress = { id: event.pointerId, start: event.timeStamp, touch: event.pointerType === "touch" };
  timer = setTimeout(() => openConnections(), HOLD);
}

// Timers can be delayed under load. A finished hold is still not a tap.
function finishPress(event) {
  if (markPress?.id !== event.pointerId) return;
  if (event.timeStamp - markPress.start >= HOLD) openConnections();
  cancelHold();
}

export function setUpHold() {
  mark.addEventListener("contextmenu", openConnections);
  mark.addEventListener("keydown", event => {
    const asksForMenu = event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
    if (asksForMenu) openConnections(event);
    else wasHeld = false;
  });
  mark.addEventListener("pointerdown", startPress);
  window.addEventListener("pointerup", finishPress, true);
  const cancel = event => {
    if (markPress?.id === event.pointerId) cancelHold();
  };
  for (const name of ["pointercancel", "lostpointercapture"]) window.addEventListener(name, cancel, true);
  window.addEventListener("blur", cancelHold);
}
