// The mark: a tap opens the capsule (its last button, in the mark's place, closes it); a drag moves it, and let go it
// settles on the nearer side.
import { c } from "./config.js";
import { openConnections } from "./connections.js";
import { keyboardLayout, layout, setUpPlace, usable } from "./dock-layout.js";
import { bar, dock, mark, root } from "./dom.js";
import { drawFor, drawing, returnsToThread, sizeCanvas, stopDrawing, strokes } from "./draw.js";
import { sentList } from "./list.js";
import { setUpDrag } from "./mark-drag.js";
import { setUpHold, takeHold } from "./mark-hold.js";
import { attached, besideOK, closePanels, panelOpen, placePanels } from "./panels.js";
import { recording, requestingScreen } from "./record.js";
import { render, update } from "./render.js";
import { factsOf, paused } from "./signals.js";
import { asking, openQuestion, seenQ, talkTo } from "./talk.js";
import { letters } from "./theme.js";
import { picking } from "./zone.js";

// Whether the bar is open.
export let open = false;

export function foldBar() {
  open = false;
}

// Where a panel has no room beside it, the bar folds.
export function openBar() {
  open = besideOK();
}

// Whether the mark asks to link this app, with nothing else under way.
export function markNeedsPairing() {
  const isBusy = open || panelOpen() || recording || requestingScreen || drawing || picking();
  const channel = c.channel();
  return !isBusy && c.sealed(channel) && paused(channel) && !factsOf(channel).restoringLink;
}

function pressMark(event) {
  if (takeHold()) return;
  if (markNeedsPairing()) {
    openConnections(event);
    takeHold();
    return;
  }
  if (!recording && !open && !panelOpen()) {
    const task = taskToOpen();
    if (task) {
      talkTo(task);
      return;
    }
  }
  open = !open; // Draw stays as it is: only a send or «Erase strokes» turns it off
  if (!open) closePanels(); // «Close»: the panel on the bar goes with it
  update();
  // By keyboard, on to the bar: its buttons come before the mark, so Tab would leave them behind.
  const isByKeyboard = event.detail === 0 && root.activeElement === mark;
  if (open && isByKeyboard) firstButton()?.focus({ preventScroll: true });
}

// Folded: a drawing started from a conversation goes back to it; an open question not yet seen opens its own.
function taskToOpen() {
  const drawnFor = returnsToThread && drawFor && sentList().find(({ ch, id }) => ch === drawFor.ch && id === drawFor.id);
  if (drawnFor) stopDrawing();
  if (strokes.length) return drawnFor;
  return drawnFor || asking().find(task => openQuestion(task).id !== seenQ);
}

const firstButton = () => [...bar.querySelectorAll("button")].find(button => !button.hidden && !button.disabled);

// The window has another size: a panel may have room beside the bar now, or no longer have it.
function resized() {
  layout();
  if (panelOpen() && attached() !== dock.classList.contains("panel")) render();
  else placePanels();
}

// A scrollbar that comes (or goes) as the page grows changes the room with no resize: placed again then too.
function watchRoom() {
  if (!window.ResizeObserver) return;
  let last = "";
  const look = () => {
    const { width, height } = usable();
    const size = `${width}x${height}`;
    if (size === last) return;
    last = size;
    resized();
  };
  new ResizeObserver(look).observe(document.documentElement);
}

export function setUpMark() {
  setUpPlace();
  mark.style.webkitTouchCallout = "none";
  setUpHold();
  setUpDrag();
  mark.addEventListener("click", pressMark);
  addEventListener("resize", () => {
    letters();
    sizeCanvas();
    resized();
  });
  // The setting is changed elsewhere: looked at again on the way back.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && letters()) resized();
  });
  window.visualViewport?.addEventListener("resize", keyboardLayout);
  window.visualViewport?.addEventListener("scroll", keyboardLayout);
  watchRoom();
}
