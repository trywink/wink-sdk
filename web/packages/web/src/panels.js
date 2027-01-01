// Inbox always replaces the bar. Chat, replies and edits can sit beside their button on the open bar,
// on the side towards the middle, 8 from it, centred on that button's height and kept on screen,
// growing out of it (0.9 to 1 and fading in, 180 ms; closing, the other way). The button is selected meanwhile and
// closes it again; the other one switches. With no room for 340 beside the bar (a phone upright leaves 294), or for a
// capture or a recording (the bar folded), the panel goes in the middle, from the top.
import { composing, isDrawingCard, leaving, park } from "./card.js";
import { settle } from "./discard.js";
import { insets, lying, usable } from "./dock-layout.js";
import { $, bar, card, dock, opt, overpill, queueBox, replyCard, root, sayBox, scrim, stage } from "./dom.js";
import { closeInbox, showingQueue, tab } from "./inbox.js";
import { foldBar, open } from "./mark.js";
import { closeMenu } from "./menu.js";
import { cancelScreenRequest, recording } from "./record.js";
import { update } from "./render.js";
import { keepSay, leaveTalk, replying } from "./talk.js";
import { stopVoice, voice } from "./voice.js";

// The button of the bar that a panel hangs from ("chat", "queue").
export let anchor = null;

const WIDEST = 440;
// The room beside the bar that a panel needs.
const BESIDE = 340;
// From the mark's centre to a panel beside the bar, and from any panel to the edge of the page.
const FROM_BAR = 44;
const EDGE = 16;
// A height that leaves little room, and one that leaves almost none.
const SHORT = 480;
const COMPACT = 340;

export const panelOpen = () => (composing && !leaving) || showingQueue || !!replying;
export const cardVoice = () => !!voice && voice.target !== "talk";
export const talkVoice = () => !!voice && voice.target === "talk";

function room() {
  const { left, right } = insets();
  const x = parseFloat(dock.style.left) || 0;
  const isLeft = dock.classList.contains("left");
  return isLeft ? usable().width - right - EDGE - (x + FROM_BAR) : x - FROM_BAR - (left + EDGE);
}

// Phones, in any orientation: beside the bar there is too little room.
const isPhone = () => matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;
export const besideOK = () => !isPhone() && !lying() && room() >= BESIDE;
export const attached = () => panelOpen() && (!showingQueue || !!replying) && open && !!anchor && besideOK();

export function hangFrom(button) {
  anchor = button;
}

// A voice note being said in a conversation goes.
export function closePanels() {
  settle?.(false);
  cancelScreenRequest();
  park();
  if (talkVoice()) stopVoice(true, true);
  keepSay();
  closeInbox();
  leaveTalk();
  anchor = null;
  closeMenu();
}

export function foldAll() {
  foldBar();
  closePanels();
  update();
}

// What takes a tap outside a panel, so that it does not reach the page. A card beside its bar covers little of the
// page and one writes about what is seen there: the page is used as ever, and the card stays.
export const pageFree = () => composing && attached() && !isDrawingCard();

export function veil() {
  scrim.hidden = !panelOpen() || pageFree();
}

// Safari can shrink the visible viewport after drawReply has already scrolled.
// Remember the reading position before measuring the card or growing the composer.
export function talkPosition() {
  if (!replying) return null;
  const box = $(".talk");
  return { box, top: box.scrollTop, end: box.scrollHeight - box.clientHeight - box.scrollTop <= 2 };
}

function restorePosition({ box, top, end }) {
  const target = end ? box.scrollHeight - box.clientHeight : top;
  if (Math.abs(box.scrollTop - target) > 1) box.scrollTop = target;
}

// Where they are.

export function placePanels(position = talkPosition()) {
  veil();
  const page = usable();
  const button = attached() ? opt(anchor) : null;
  const height = Math.min(page.height, window.visualViewport?.height || page.height);
  const place = {
    page,
    button,
    phone: !button && (isPhone() || page.width <= WIDEST + 2 * EDGE),
    safe: insets(),
    // What is seen of the page.
    height,
    // The recording's time, over the panel.
    timeHeight: recording && !button ? 38 : 0,
  };
  // One that is closing shrinks back where it was.
  for (const panel of [card, replyCard, queueBox]) if (panel.classList.contains("shown")) placePanel(panel, place);
  if (position) restorePosition(position);
  if (!queueBox.classList.contains("shown")) return;
  const isResized = fitTabs();
  queueBox.style.setProperty("--inbox-top", $(".inbox-head").offsetHeight + "px");
  if (isResized) placePanels();
}

function placePanel(panel, place) {
  const { button, safe, height, timeHeight } = place;
  const seen = height - safe.top;
  if (panel === card) {
    card.classList.toggle("phone", place.phone);
    card.classList.toggle("compact", seen < COMPACT && !$(".words").hidden);
  }
  if (button) placeBeside(panel, place);
  else placeInMiddle(panel, place);
  if (panel === replyCard) {
    const isCompact = seen < COMPACT;
    replyCard.classList.toggle("short", !isCompact && seen < SHORT);
    replyCard.classList.toggle("compact", isCompact);
    $(".hide-keyboard").hidden = !isCompact || root.activeElement !== sayBox;
  }
  if (panel !== queueBox) keepInSight(panel, place);
  if (timeHeight) overpill.style.top = parseFloat(panel.style.top) - timeHeight + "px";
}

// Beside the bar, centred on its button and growing out of it.
function placeBeside(panel, { page, button, safe }) {
  const x = parseFloat(dock.style.left) || 0;
  const y = parseFloat(dock.style.top) || 0;
  const isLeft = dock.classList.contains("left");
  const width = Math.min(WIDEST, room());
  panel.style.width = width + "px";
  panel.style.maxHeight = panel === card ? "" : page.height - safe.top - safe.bottom - 2 * EDGE + "px";
  const barTop = dock.classList.contains("down") ? y - 36 : y + 36 - bar.offsetHeight;
  const buttonY = barTop + button.offsetTop + button.offsetHeight / 2;
  const height = heightOf(panel);
  const top = Math.max(safe.top + EDGE, Math.min(page.height - safe.bottom - EDGE - height, buttonY - height / 2));
  panel.style.left = (isLeft ? x + FROM_BAR : x - FROM_BAR - width) + "px";
  panel.style.top = top + "px";
  panel.style.transformOrigin = `${isLeft ? 0 : width}px ${buttonY - top}px`;
}

function placeInMiddle(panel, { page, safe, timeHeight, phone }) {
  // The free Inbox and composer use the phone overlay's safe-area margins.
  if (phone && (panel === queueBox || panel === card)) {
    const left = Math.max(EDGE, safe.left);
    const room = Math.max(0, page.width - left - Math.max(EDGE, safe.right));
    const width = Math.min(WIDEST, room);
    const top = safe.top + 8 + timeHeight;
    Object.assign(panel.style, {
      width: width + "px",
      left: left + (room - width) / 2 + "px",
      top: top + "px",
      transformOrigin: "50% 0",
      maxHeight: Math.max(0, page.height - top - safe.bottom - 12) + "px",
    });
    return;
  }
  const width = Math.min(WIDEST, page.width - 2 * EDGE);
  const top = Math.max(EDGE + timeHeight, Math.min(page.height * 0.08, 72));
  Object.assign(panel.style, {
    width: width + "px",
    left: (page.width - width) / 2 + "px",
    top: top + "px",
    transformOrigin: "50% 0",
    maxHeight: panel === card ? "" : page.height - top - EDGE + "px",
  });
}

// One that is written in stays whole: inside the safe area, and over the keyboard.
function keepInSight(panel, { page, safe, height, timeHeight, phone }) {
  const phoneCard = phone && panel === card;
  const margin = height < COMPACT ? 4 : EDGE;
  const highest = (phoneCard ? safe.top + 8 : Math.max(margin, safe.top)) + timeHeight;
  const lowest = phoneCard ? Math.min(height - 8, page.height - safe.bottom - 12) : Math.min(height - margin, page.height - safe.bottom);
  panel.style.maxHeight = Math.max(0, lowest - highest) + "px";
  const top = Math.max(highest, Math.min(parseFloat(panel.style.top), lowest - heightOf(panel)));
  panel.style.top = top + (window.visualViewport?.offsetTop || 0) + "px";
}

// Its height, or the one that it is going to, from a conversation to another.
const heightOf = panel => parseFloat(panel.style.height) || panel.offsetHeight;

let fittedTabs = "";

// The sheet may already be open when the fallback font gives way to Inter.
export function refitTabs() {
  fittedTabs = "";
  if (queueBox.classList.contains("shown")) placePanels();
}

// The names of the Inbox's tabs, smaller where they do not fit. True when its height may have changed: it is placed again.
function fitTabs() {
  const tabs = $(".seg");
  const labels = [...tabs.querySelectorAll(".lab")];
  const letters = stage.style.getPropertyValue("--wk-size");
  const key = [queueBox.style.width, letters, tab, ...labels.map(label => label.textContent)].join("|");
  if (key === fittedTabs) return false;
  fittedTabs = key;
  const before = tabs.dataset.fit || "";
  for (const level of ["", "tight", "small", "stack"]) {
    tabs.dataset.fit = level;
    // The buttons keep their intrinsic minima. They fit if the last leaves the same inset as the first,
    // even while the sheet scales into view.
    const { left, right } = tabs.getBoundingClientRect();
    const inset = tabs.firstElementChild.getBoundingClientRect().left - left;
    if (tabs.lastElementChild.getBoundingClientRect().right <= right - inset + 0.5) break;
  }
  return tabs.dataset.fit !== before;
}
