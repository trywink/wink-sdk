// The gestures of the viewer, the iPhone's: two fingers or a double tap enlarge a capture, one finger moves it then, and
// as it was, pulled down, it closes. With a mouse, a double click, and a trackpad's two fingers.
import { closeViewer, viewer, viewing } from "./viewer.js";

const MAX_ZOOM = 5;
const TAP_ZOOM = 2.5;
const AS_IT_WAS = { zoom: 1, x: 0, y: 0, pull: 0 };

const look = { ...AS_IT_WAS };
// Where each finger is, by its pointer.
const fingers = new Map();
// What the fingers do: from where, and the `way` it goes ("move", "scroll", "pull" or "none") once it is known.
let gesture = null;
let lastTap = null;
let hasSwept = false;

const picture = () => viewer.querySelector(".vmedia .crop, .vmedia > img");
const mediaBox = () => viewer.querySelector(".vmedia");

// How it is seen.

function showLook(isSmooth = false) {
  const box = mediaBox();
  const shown = picture();
  const isAnimated = isSmooth && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const transition = isAnimated ? "transform .2s ease-out,opacity .2s ease-out" : "";
  if (shown) {
    // Its edges never come inside where they were.
    look.x = within(look.x, (shown.offsetWidth * (look.zoom - 1)) / 2);
    look.y = within(look.y, (shown.offsetHeight * (look.zoom - 1)) / 2);
    shown.style.transition = transition;
    shown.style.transform = look.zoom > 1 ? `translate(${look.x}px,${look.y}px) scale(${look.zoom})` : "";
  }
  viewer.classList.toggle("near", look.zoom > 1);
  box.style.transition = transition;
  box.style.transform = look.pull ? `translateY(${look.pull}px)` : "";
  box.style.opacity = look.pull ? 1 - Math.min(0.5, look.pull / 400) : "";
}

const within = (value, most) => Math.max(-most, Math.min(most, value));

function enlarge(zoom) {
  look.zoom = Math.max(1, Math.min(MAX_ZOOM, zoom));
}

export function resetLook() {
  fingers.clear();
  gesture = lastTap = null;
  Object.assign(look, AS_IT_WAS);
  showLook();
}

// The end of a drag is no tap: says whether there was one, once.
export function takeSwept() {
  const hadSwept = hasSwept;
  hasSwept = false;
  return hadSwept;
}

// The fingers.

const spanOf = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Starts from where the fingers are now.
function grip({ timeStamp }) {
  const all = [...fingers.values()];
  const [first, second] = all;
  const middle = side => all.reduce((sum, finger) => sum + finger[side], 0) / all.length;
  gesture = {
    x: middle("x"),
    y: middle("y"),
    span: second ? spanOf(first, second) : 0,
    look: { ...look },
    scroll: mediaBox().scrollTop,
    hasMoved: gesture?.hasMoved || !!second,
    way: null,
    last: [[timeStamp, first?.y]],
  };
}

function press(event) {
  if (!viewing || event.button || event.target.closest("button,input,audio")) return;
  if (!fingers.size) {
    gesture = null;
    hasSwept = false;
  }
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  grip(event);
}

function move(event) {
  if (!gesture || !fingers.has(event.pointerId)) return;
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const [first, second] = fingers.values();
  if (second) {
    if (!picture() || !gesture.span) return;
    look.pull = 0;
    enlarge((gesture.look.zoom * spanOf(first, second)) / gesture.span);
    showLook();
    return;
  }
  const dx = first.x - gesture.x;
  const dy = first.y - gesture.y;
  if (!gesture.hasMoved && Math.hypot(dx, dy) < 12) return;
  if (!gesture.way) {
    gesture.way = wayOf(event, dx, dy);
    try {
      viewer.setPointerCapture(event.pointerId);
    } catch {
      // Let go already.
    }
  }
  gesture.hasMoved = true;
  follow(event, first, dx, dy);
  showLook();
}

function wayOf({ pointerType }, dx, dy) {
  if (look.zoom > 1) return "move";
  if (pointerType === "mouse" || Math.abs(dy) <= Math.abs(dx)) return "none";
  return dy > 0 && !gesture.scroll ? "pull" : "scroll";
}

function follow({ timeStamp }, finger, dx, dy) {
  switch (gesture.way) {
    case "move":
      look.x = gesture.look.x + dx;
      look.y = gesture.look.y + dy;
      break;
    case "scroll": // to a voice note under a tall video
      mediaBox().scrollTop = gesture.scroll - dy;
      break;
    case "pull":
      look.pull = Math.max(0, dy);
      gesture.last = [...gesture.last.filter(([time]) => timeStamp - time < 100), [timeStamp, finger.y]];
      break;
  }
}

function letGo(event) {
  if (!fingers.delete(event.pointerId) || !gesture) return;
  // One of two: the other goes on.
  if (fingers.size) {
    grip(event);
    return;
  }
  const ended = gesture;
  gesture = null;
  hasSwept = ended.hasMoved;
  if (event.type === "pointercancel") look.pull = 0;
  else if (ended.way === "pull") {
    if (isThrownAway(event, ended)) {
      closeViewer();
      return;
    }
    look.pull = 0;
  } else if (!ended.hasMoved && picture()?.contains(event.target)) tap(event);
  showLook(true);
}

// By where it was going, as well as how far it came.
function isThrownAway({ clientY, timeStamp }, { last }) {
  const [time, y] = last[0];
  const speed = (clientY - y) / Math.max(16, timeStamp - time);
  return look.pull > 120 || look.pull + speed * 500 > 300;
}

function tap({ timeStamp, clientX, clientY }) {
  const isNear = lastTap && Math.hypot(clientX - lastTap.x, clientY - lastTap.y) < 30;
  const isDouble = isNear && timeStamp - lastTap.time < 350;
  lastTap = isDouble ? null : { time: timeStamp, x: clientX, y: clientY };
  if (!isDouble) return;
  enlarge(look.zoom > 1 ? 1 : TAP_ZOOM);
  look.x = look.y = 0;
}

function turnWheel(event) {
  if (!viewing || !picture() || (!event.ctrlKey && look.zoom === 1)) return;
  event.preventDefault();
  if (event.ctrlKey) enlarge(look.zoom * Math.exp(-event.deltaY / 100));
  else {
    look.x -= event.deltaX;
    look.y -= event.deltaY;
  }
  showLook();
}

export function setUpGestures() {
  viewer.addEventListener("pointerdown", press);
  viewer.addEventListener("pointermove", move);
  viewer.addEventListener("pointerup", letGo);
  viewer.addEventListener("pointercancel", letGo);
  viewer.addEventListener("wheel", turnWheel, { passive: false });
}
