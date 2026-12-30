// The overlay folds as the page is used: a tap, a click, the wheel, a key, or scrolling it.
import { composing } from "./card.js";
import { connections } from "./connections.js";
import { host, root, sayBox, scrim } from "./dom.js";
import { cardStays } from "./inbox.js";
import { foldBar, open } from "./mark.js";
import { foldAll, pageFree, panelOpen } from "./panels.js";
import { requestingScreen } from "./record.js";
import { update } from "./render.js";
import { replying } from "./talk.js";
import { viewer } from "./viewer.js";
import { hiddenNow } from "./visibility.js";
import { voice } from "./voice.js";
import { picking } from "./zone.js";

const MODIFIERS = /^(Shift|Control|Alt|AltGraph|Meta|CapsLock|Fn)$/;

// When Tab was last pressed: the page scrolls after the focus by itself.
let tabbedAt = -1000;
// The finger on the backdrop, until it moves.
let backdropTouch = null;

// The open bar, with no panel on it, folds when the page is used, and the page still gets it all. The queue folds it by its
// own rule (inbox.js); the card and drawing, never so.
function foldOnPage(event) {
  if (!open || panelOpen() || hiddenNow || event.composedPath().includes(host)) return;
  foldBar();
  update();
}

function foldOnScroll(event) {
  if (event.type === "wheel" && event.ctrlKey) return; // two fingers that zoom: the browser tells it as a wheel
  const canFold = (open || panelOpen()) && !pageFree() && !hiddenNow;
  if (!canFold || isBusy()) return;
  const path = event.composedPath();
  if (path.includes(host) && !path.includes(scrim)) return;
  // Focus and the software keyboard can scroll the document on their own.
  const isWriting = composing || (replying && root.activeElement === sayBox);
  if (event.type === "scroll" && (isWriting || event.timeStamp - tabbedAt < 500)) return;
  foldAll();
}

const isBusy = () => cardStays() || connections.open || !viewer.hidden || picking() || !!voice || !!requestingScreen;

// The transparent backdrop receives the initial touch even when Safari scrolls the page behind it. A pan does not produce
// the click used for outside taps.
function panBackdrop(event) {
  const [touch] = event.touches;
  if (!backdropTouch || event.touches.length !== 1 || touch.identifier !== backdropTouch.identifier) return;
  if (Math.abs(touch.clientY - backdropTouch.clientY) < 10) return;
  backdropTouch = null;
  foldOnScroll(event);
}

export function setUpFoldOnPage() {
  const watch = { passive: true, capture: true };
  const pressKey = event => {
    if (event.key === "Tab") tabbedAt = event.timeStamp;
    if (!MODIFIERS.test(event.key)) foldOnPage(event);
  };
  addEventListener("pointerdown", foldOnPage, watch);
  addEventListener("keydown", pressKey, true);
  addEventListener("wheel", foldOnScroll, watch);
  addEventListener("scroll", foldOnScroll, watch);
  const touchBackdrop = ({ touches }) => {
    backdropTouch = touches.length === 1 ? touches[0] : null;
  };
  scrim.addEventListener("touchstart", touchBackdrop, watch);
  scrim.addEventListener("touchmove", panBackdrop, watch);
}
