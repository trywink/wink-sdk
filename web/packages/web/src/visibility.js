// Show and hide: ⌥⇧W on a keyboard, three taps with three fingers on a touch screen. Hidden,
// nothing of the overlay is on screen — a recording stopped (its card set aside, back with Chat), the bar folded;
// the strokes and Draw stay as they were — and it stays so on this site after a reload; shown again, the mark is
// where it was. Only the shortcut itself is kept from the page; the taps are just watched.
import { connections } from "./connections.js";
import { layout } from "./dock-layout.js";
import { host } from "./dom.js";
import { sizeCanvas } from "./draw.js";
import { foldBar } from "./mark.js";
import { stopDragging } from "./mark-drag.js";
import { closePanels } from "./panels.js";
import { cancelScreenRequest, recording } from "./record.js";
import { update } from "./render.js";
import { stopSharing } from "./share.js";
import { HIDDEN } from "./store.js";
import { closeViewer } from "./viewer.js";
import { cancelVoiceRequest, stopVoice, voice } from "./voice.js";
import { closePicker, forgetTool, picking } from "./zone.js";

// Three fingers: how far they can move, how long a tap can be and how soon the next one comes.
const SLACK = 24;
const TAP_TIME = 450;
const NEXT_TAP = 700;

// Hidden on this site: mounted, but nothing of it on screen.
export let hiddenNow;

export function setHidden(isHidden) {
  if (isHidden === hiddenNow) return;
  if (isHidden) {
    closeViewer();
    if (connections.open) connections.close();
  }
  hiddenNow = isHidden;
  keepHidden();
  if (isHidden) hide();
  else show();
}

function keepHidden() {
  try {
    if (hiddenNow) localStorage.setItem(HIDDEN, "1");
    else localStorage.removeItem(HIDDEN);
  } catch {
    // Private mode.
  }
}

function hide() {
  cancelScreenRequest();
  cancelVoiceRequest();
  if (picking()) {
    closePicker();
    forgetTool();
  }
  if (recording) recording.stop();
  stopSharing();
  if (voice) stopVoice(true, true);
  stopDragging();
  foldBar();
  closePanels();
  update(); // Draw stays on (only a send or «Erase strokes» turn it off)
  host.style.setProperty("display", "none", "important");
}

function show() {
  host.style.removeProperty("display");
  sizeCanvas();
  layout();
  update();
}

// The overlay in the page, hidden if it was left so.
export function putOnPage() {
  try {
    hiddenNow = localStorage.getItem(HIDDEN) === "1";
  } catch {
    hiddenNow = false;
  }
  if (hiddenNow) host.style.setProperty("display", "none", "important");
  (document.body || document.documentElement).appendChild(host);
}

function pressShortcut(event) {
  const isShortcut = event.code === "KeyW" && event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey;
  if (!isShortcut) return;
  event.preventDefault();
  if (!event.repeat) setHidden(!hiddenNow);
}

// Three taps with three fingers.

// The three fingers that are down, spoiled when they move or another one comes.
let fingers = null;
let taps = 0;
let lastTap = 0;

function touchDown({ touches }) {
  if (touches.length === 3 && !fingers) {
    const from = new Map([...touches].map(({ identifier, clientX, clientY }) => [identifier, { x: clientX, y: clientY }]));
    fingers = { at: performance.now(), from, isSpoiled: false };
  } else if (fingers && touches.length !== 3)
    fingers.isSpoiled = true; // a fourth finger, or one back again
  else if (touches.length > 3) fingers = { isSpoiled: true };
}

function touchMoved({ touches }) {
  if (!fingers || fingers.isSpoiled) return;
  for (const { identifier, clientX, clientY } of touches) {
    const from = fingers.from.get(identifier);
    if (from && Math.hypot(clientX - from.x, clientY - from.y) > SLACK) fingers.isSpoiled = true;
  }
}

function touchUp({ touches, type }) {
  if (touches.length) return;
  const now = performance.now();
  const isTap = fingers && !fingers.isSpoiled && type === "touchend" && now - fingers.at < TAP_TIME;
  fingers = null;
  if (!isTap) {
    taps = 0;
    return;
  }
  taps = now - lastTap < NEXT_TAP ? taps + 1 : 1;
  lastTap = now;
  if (taps < 3) return;
  taps = 0;
  setHidden(!hiddenNow);
}

export function setUpVisibility() {
  const watch = { passive: true, capture: true };
  addEventListener("keydown", pressShortcut, true);
  addEventListener("touchstart", touchDown, watch);
  addEventListener("touchmove", touchMoved, watch);
  addEventListener("touchend", touchUp, watch);
  addEventListener("touchcancel", touchUp, watch);
}
