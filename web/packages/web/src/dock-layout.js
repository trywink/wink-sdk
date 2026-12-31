// Where the mark and its bar are: 16 from the safe area, anchored to the nearer side (SPECS.md), whole on the screen and
// over the keyboard.
import { composing } from "./card.js";
import { fitConnections } from "./connections.js";
import { bar, dock, safeBox, stage } from "./dom.js";
import { drawing } from "./draw.js";
import { open } from "./mark.js";
import { attached, placePanels } from "./panels.js";
import { recording } from "./record.js";
import { PLACE } from "./store.js";
import { replying } from "./talk.js";

// From the safe area to the mark's centre, and half of the mark with its button in the bar.
const EDGE = 16 + 32;
const HALF = 36;
// The open capsule's height, and its height where that does not fit.
const BAR = 420;
const COMPACT = 352;
// The pencil, eraser and Chat in a single group, with the mark.
const DRAWING = 240;
const COMPACT_DRAWING = 210;
// What stays free around the bar.
const MARGIN = 8;
// More on the right, where the badge hangs over the mark's corner: 8 at least from the edge.
const BADGE = 12;

// Where it was left: its side, and how far down what is seen of the page.
let place;
// While dragging, where the finger takes it.
let dragAt = null;
// Over the keyboard.
let isRaised = false;
// Closed, and still going: the bar keeps lying down until it has gone.
let isFading = false;

// The room.

export function insets() {
  const style = getComputedStyle(safeBox);
  const size = side => parseFloat(style[side]) || 0;
  return { top: size("paddingTop"), right: size("paddingRight"), bottom: size("paddingBottom"), left: size("paddingLeft") };
}

// The room the page leaves: without its scrollbars, which would cover the badge. Not the window's: Safari shortens
// that one with the keyboard, and what is fixed to the page is still laid out in all of it.
export function usable() {
  const page = document.compatMode === "BackCompat" ? document.body : document.documentElement;
  return { width: page?.clientWidth || innerWidth, height: page?.clientHeight || innerHeight };
}

// What is seen of it: all, or what the on-screen keyboard leaves. A pinch and the browser's own bars are no keyboard.
function inSight() {
  const { width, height } = usable();
  const viewport = window.visualViewport;
  const hasKeyboard = viewport && height - viewport.height * viewport.scale > 100;
  if (!hasKeyboard) return { x: 0, y: 0, width, height };
  return { x: viewport.offsetLeft, y: viewport.offsetTop, width: viewport.width, height: viewport.height, keyboard: true };
}

// The room for the open bar, 8 from the top and the bottom.
function barRoom(seen = usable()) {
  const { top, bottom } = insets();
  return seen.height - top - (seen.keyboard ? 0 : bottom) - 2 * MARGIN;
}

// Whether the bar lies down, where not even the compact one stands.
export const lying = () => barRoom() < COMPACT;

// The place.

export function layout() {
  const safe = insets();
  const room = usable();
  let seen = inSight();
  // What is at the foot of the page goes over the keyboard too.
  stage.style.setProperty("--wk-under", room.height - seen.y - seen.height + "px");
  // With a panel beside the bar and no room for it over the keyboard, the bar stays where it is.
  if (seen.keyboard && open && attached() && barRoom(seen) < COMPACT) seen = { x: 0, y: 0, ...room };

  const isCompact = barRoom(seen) < BAR;
  const mini = !open && drawing && !recording;
  const isFlat = mini ? barRoom(seen) < COMPACT_DRAWING : (open || isFading) && barRoom(seen) < COMPACT;
  const height = mini ? (isCompact ? COMPACT_DRAWING : DRAWING) : isCompact ? COMPACT : BAR;
  const limits = limitsOf(seen, safe, isFlat);
  let x = markX(limits);
  const isLeft = x < seen.x + seen.width / 2;
  let y = markY(limits, seen, room);
  // The capsule grows up, unless there is no room above and more below.
  const fitsAbove = y - seen.y + HALF >= height + MARGIN;
  const growsDown = !isFlat && !fitsAbove && seen.y + seen.height - y > y - seen.y;
  if ((open || mini) && !isFlat && !dragAt) y = wholeBarY(y, { seen, safe, height, growsDown });
  glide(!!seen.keyboard, y);

  const width = Math.min(mini ? DRAWING : BAR, seen.width - safe.left - safe.right - 32);
  // Lying down it goes with the finger as far as it is whole, and past the middle it is at the other side.
  if (isFlat && dragAt) {
    const farthest = seen.x + seen.width - safe.right - MARGIN - width + HALF;
    const nearest = seen.x + safe.left + MARGIN + width - HALF;
    x = isLeft ? Math.min(x, farthest) : Math.max(x, nearest);
  }
  dock.style.setProperty("--flat", width + "px");
  dock.style.left = x + "px";
  dock.style.top = y + "px";
  dock.classList.toggle("compact", isCompact);
  dock.classList.toggle("flat", isFlat);
  // The recording's time, where there is no room over it.
  dock.classList.toggle("under", isFlat && y - seen.y - HALF - safe.top < 56);
  // Tooltips and notes go to the side with room.
  dock.classList.toggle("left", isLeft);
  dock.classList.toggle("down", growsDown);
  if (dragAt) placePanels(); // a panel on the bar goes with it
}

// Where the mark's centre can be.
function limitsOf(seen, safe, isFlat) {
  const minX = seen.x + safe.left + EDGE;
  const minY = seen.y + safe.top + EDGE;
  const foot = seen.keyboard ? MARGIN + (isFlat ? HALF : 32) : safe.bottom + EDGE;
  return {
    minX,
    maxX: Math.max(minX, seen.x + seen.width - safe.right - EDGE - BADGE),
    minY,
    maxY: Math.max(minY, seen.y + seen.height - foot),
  };
}

const clamp = (value, lowest, highest) => Math.min(highest, Math.max(lowest, value));

// Dragged, it keeps the same 16 from the edges, so its badge and labels are never cut.
function markX({ minX, maxX }) {
  if (dragAt) return clamp(dragAt.x, minX, maxX);
  return place.side === "left" ? minX : maxX;
}

// Its place on the screen, or as near as it is seen: the place is kept, for when the keyboard goes. The first time, as on
// iOS: clear of what a page keeps in its corner.
function markY({ minY, maxY }, seen, room) {
  if (dragAt) return clamp(dragAt.y, minY, maxY);
  return clamp(seen.y + (typeof place.y === "number" ? place.y : room.height * 0.8), minY, maxY);
}

// Open, the whole bar is on the screen: it moves as little as it needs, and goes back as it closes.
function wholeBarY(y, { seen, safe, height, growsDown }) {
  const above = growsDown ? HALF : height - HALF;
  const foot = seen.keyboard ? 0 : safe.bottom;
  return Math.max(seen.y + safe.top + MARGIN + above, Math.min(y, seen.y + seen.height - foot - MARGIN - (height - above)));
}

// It glides as the keyboard comes and goes, and keeps up with what is scrolled meanwhile.
function glide(hasKeyboard, y) {
  if (isRaised !== hasKeyboard) {
    isRaised = hasKeyboard;
    dock.classList.add("settle");
  } else if (isRaised && dock.style.top !== y + "px") dock.classList.remove("settle");
}

export function keyboardLayout() {
  fitConnections();
  if (isRaised || inSight().keyboard) layout();
  if (composing || replying) placePanels();
}

// Opening and closing.

export function showFold() {
  if (dock.classList.contains("open") === !!open && dock.classList.contains("writing") === (!open && drawing && !recording)) return;
  isFading = !open && !drawing && !recording && dock.classList.contains("flat");
  dock.classList.toggle("open", open);
  layout();
  if (isFading) waitUntilGone();
}

// Looked at in each picture: the end of a transition is not always told.
function waitUntilGone() {
  if (open || !isFading) return;
  const isSeen = bar.getClientRects().length && getComputedStyle(bar).visibility !== "hidden";
  if (isSeen) {
    requestAnimationFrame(waitUntilGone);
    return;
  }
  isFading = false;
  layout();
}

// Dragging.

export function dragTo(point) {
  dragAt = point;
  layout();
}

export function forgetDrag() {
  dragAt = null;
}

// Let go, it settles on the nearer side, and stays there the next time.
export function settle() {
  if (!dragAt) return;
  const seen = inSight();
  place = { side: dragAt.x < seen.x + seen.width / 2 ? "left" : "right", y: dragAt.y - seen.y };
  dragAt = null;
  dock.classList.add("settle");
  layout();
  try {
    localStorage.setItem(PLACE, JSON.stringify(place));
  } catch {
    // Full.
  }
}

function keptPlace() {
  try {
    return JSON.parse(localStorage.getItem(PLACE)) || {};
  } catch {
    return {};
  }
}

export function setUpPlace() {
  place = keptPlace();
  if (place.side === "left" || place.side === "right") return;
  const isLeft = place.x != null && place.x < usable().width / 2;
  place = { side: isLeft ? "left" : "right", y: place.y };
}
