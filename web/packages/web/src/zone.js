// What to take, a part of the page or all of it: asked alike by Capture and by Record.
import { captureArea } from "./capture.js";
import { compose, composing, editing, inThread, parked, resume } from "./card.js";
import { c } from "./config.js";
import { usable } from "./dock-layout.js";
import { $, dock, host, opt, stage, text } from "./dom.js";
import { ownsInk } from "./draw.js";
import { foldBar } from "./mark.js";
import { closePanels, panelOpen } from "./panels.js";
import { cancelScreenRequest, startRecording } from "./record.js";
import { handles, update } from "./render.js";
import { draftOf, resumeThreadAttachment, sayDrafts, talkTo } from "./talk.js";
import { L } from "./text.js";
import { hiddenNow } from "./visibility.js";
import { micOK } from "./voice.js";

// A tap, and the smallest area that can be marked, in pixels.
const TAP = 10;
const SMALLEST = 24;

export let picker;
export let rectBox;
export let frame;

// What was tapped in a conversation is for it (toolFor); Record in the card of an edit gives it the recording (editFor),
// and in a new card, to that card (cardFor).
export let toolFor = null;
export let editFor = null;
export let cardFor = null;
// Capture and Record ask alike what to take: dragging takes that area when let go, a tap the whole screen. For a
// capture what was open waits behind, as it was, and comes back when it is cancelled.
export let capturing = null;
// The area marked, and where its first corner is.
let zone = null;
let corner = null;
let wholeTap = false;

export const picking = () => !$(".zonepick").hidden;

export function forgetTool() {
  toolFor = editFor = cardFor = null;
}

// Asking.

export function pickCapture(into = inThread) {
  if (!ownsInk(into)) return;
  cancelScreenRequest();
  capturing = { into };
  openPicker();
}

export function pickZone(thread = inThread) {
  if (!ownsInk(thread)) return;
  cancelScreenRequest();
  const isNewCard = composing && !editing;
  toolFor = thread;
  editFor = !thread && editing && composing ? { item: editing, words: text.value } : null;
  cardFor = !thread && isNewCard ? (inThread ?? true) : null;
  capturing = null;
  closePanels();
  foldBar();
  openPicker();
  hintMicrophone();
}

function openPicker() {
  forgetZone();
  $(".zbar .hint").hidden = true;
  stage.classList.add("picking");
  picker.hidden = false;
  update();
  if (!pageFocus()) opt("zone-whole").focus({ preventScroll: true });
}

export function closePicker() {
  capturing = zone = corner = null;
  stage.classList.remove("picking");
  picker.hidden = true;
}

// What has the focus in the page keeps it while the mark, the bar and the area are touched. Some of what is worth a
// capture is there only with it: what a field says is wrong, its suggestions, and a phone's keyboard. Not a frame:
// its inside is not in a capture, and its keys never reach this page.
function pageFocus() {
  const focused = document.activeElement;
  const isNone = !focused || [host, document.body, document.documentElement].includes(focused);
  return !isNone && focused.localName !== "iframe";
}

// Recording takes the voice too where it can, and the browser asks for it. Known beforehand that it cannot, it says so.
export const offersVoice = ch => micOK && handles("voice", ch);

async function hintMicrophone() {
  const sayUnavailable = () => {
    const hint = $(".zbar .hint");
    hint.textContent = L("Microphone unavailable.");
    hint.hidden = false;
  };
  if (!offersVoice(toolFor?.ch ?? editFor?.item.ch ?? c.channel())) {
    sayUnavailable();
    return;
  }
  const access = await navigator.permissions?.query({ name: "microphone" }).catch(() => null);
  if (access?.state === "denied" && picking() && !capturing) sayUnavailable();
}

// Choosing.

// What was marked, or everything with a tap.
function choose(area) {
  if (capturing) {
    captureArea(area);
    return;
  }
  closePicker();
  startRecording(area);
}

// Cancelled: back where Record was tapped.
export function cancelZone() {
  if (capturing) {
    closePicker();
    update();
    return;
  }
  const from = { thread: toolFor, edit: editFor, card: cardFor };
  closePicker();
  forgetTool();
  update();
  backFrom(from);
}

// No recording after all: what it was asked from, as it was.
export function backFrom({ thread, edit, card }) {
  if (hiddenNow || panelOpen()) return;
  if (thread) talkTo(thread);
  else if (edit) compose(null, { item: edit.item, words: edit.words });
  else if (card === true) {
    if (parked) resume();
    else compose(null);
  } else if (card && !resumeThreadAttachment(card)) compose(null, { thread: card, words: sayDrafts[draftOf(card)] || "" });
}

// Marking an area.

// Shows an area in an element, or hides it. `isOutside`: the frame's 2, and 3 clear: in a scaled picture what touches the
// area bleeds into it.
export function showZone(area, element, isOutside = false) {
  element.hidden = !area;
  if (!area) return;
  const spare = isOutside ? 5 : 0;
  Object.assign(element.style, {
    left: area.x - spare + "px",
    top: area.y - spare + "px",
    width: area.width + 2 * spare + "px",
    height: area.height + 2 * spare + "px",
  });
}

function forgetZone() {
  wholeTap = false;
  zone = corner = null;
  showZone(null, rectBox);
}

function startZone(event) {
  if (corner || !event.isPrimary || event.button !== 0 || event.buttons & ~1) return forgetZone();
  wholeTap = false;
  const whole = opt("zone-whole").contains(event.target);
  if (!whole && event.target.closest?.(".zbar")) return;
  forgetZone();
  (whole ? opt("zone-whole") : picker).setPointerCapture(event.pointerId);
  corner = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, whole, dragged: false };
}

function pastTap({ clientX, clientY }) {
  return Math.hypot(clientX - corner.x, clientY - corner.y) >= TAP;
}

function moveZone(event) {
  if (!corner || event.pointerId !== corner.pointerId) return;
  // A second mouse button can change the chord without a new pointerdown.
  if (!event.isPrimary || event.button > 0 || event.buttons & ~1) return forgetZone();
  // A drag that comes back to the start must never turn into a whole-screen tap.
  corner.dragged ||= pastTap(event) || !!event.getCoalescedEvents?.().some(pastTap);
  if (corner.whole) return;
  const { clientX, clientY } = event;
  // Let go past the edge, or over a scrollbar: as far as the page goes.
  const page = usable();
  const x = Math.max(0, Math.min(page.width, clientX));
  const y = Math.max(0, Math.min(page.height, clientY));
  zone = { x: Math.min(corner.x, x), y: Math.min(corner.y, y), width: Math.abs(x - corner.x), height: Math.abs(y - corner.y) };
  showZone(zone, rectBox);
}

function endZone(event) {
  if (!corner || event.pointerId !== corner.pointerId) return;
  if (event.button !== 0 || event.buttons || !event.isPrimary) return forgetZone();
  moveZone(event);
  if (corner.whole) {
    wholeTap = !corner.dragged;
    corner = null;
    return;
  }
  const tap = !corner.dragged;
  corner = null;
  if (tap) choose(null);
  else if (zone?.width >= SMALLEST && zone.height >= SMALLEST) choose(zone);
  else forgetZone(); // a line is neither: marked again
}

// The picker answers to its keys while the page has the focus too: they would press the page's button, or send its form.
function pressPickerKey(event) {
  if (!picking() || event.composedPath().includes(host) || !["Enter", " ", "Escape"].includes(event.key)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.key === "Escape") cancelZone();
  else choose(null);
}

export function setUpZone() {
  picker = $(".zonepick");
  rectBox = $(".zonepick .rect");
  frame = $(".recframe");
  opt("capture").addEventListener("click", () => pickCapture());
  for (const element of [dock, picker])
    element.addEventListener("mousedown", event => {
      if (pageFocus()) event.preventDefault();
    });
  addEventListener("keydown", pressPickerKey, true);
  picker.addEventListener("pointerdown", startZone);
  picker.addEventListener("pointermove", moveZone);
  picker.addEventListener("pointerup", endZone);
  for (const type of ["pointercancel", "lostpointercapture"]) {
    picker.addEventListener(type, event => {
      if (corner?.pointerId === event.pointerId) forgetZone();
    });
  }
  opt("zone-cancel").addEventListener("click", cancelZone);
  window.addEventListener("blur", () => {
    if (picking()) forgetZone();
  });
  // A native click can follow a drag that ends back on the button. Keyboard and
  // assistive clicks have no pointer sequence and use a click count of zero.
  opt("zone-whole").onclick = event => {
    if (!picking() || (event.detail && !wholeTap)) return;
    wholeTap = false;
    choose(null);
  };
}
