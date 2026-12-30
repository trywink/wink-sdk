// Actions in a row of the Inbox, and a menu on its ellipsis for keyboard and screen reader users.
import { compose } from "./card.js";
import { discardMedia, discardable } from "./discard.js";
import { usable } from "./dock-layout.js";
import { list, menu, opt, root } from "./dom.js";
import { focusRow } from "./focus.js";
import { mine } from "./list.js";
import { render } from "./render.js";
import { cancel } from "./take-back.js";
import { stateOf } from "./tasks.js";
import { L } from "./text.js";

// How long a press is, in milliseconds, and how far it can move, in pixels.
const LONG_PRESS = 400;
const SLACK = 8;

// The task whose menu is open, and the id of the one whose actions are open inside its row.
export let menuFor = null;
export let actionsFor = null;
// The click that ends a long press, or that closes the menu.
let skipClick = false;
let press = null;
let isFinger = false;

export function menuTookClick() {
  const isTaken = skipClick;
  skipClick = false;
  return isTaken;
}

export function closeRowActions() {
  actionsFor = null;
}

// Opening and closing.

const findItem = id => mine().find(item => item.id === id);
const isOpenState = state => state === "toSend" || state === "working";

export function openMenuAt(row, button) {
  const { left, width, bottom } = button.getBoundingClientRect();
  openMenu(row.dataset.id, left + width / 2, bottom - 12);
  if (menuFor) menuItems()[0]?.focus({ preventScroll: true });
}

function openMenu(id, x, y) {
  const item = findItem(id);
  if (!item) return;
  const state = stateOf(item);
  const canDiscard = state === "failed" && discardable(item).length > 0;
  if (!isOpenState(state) && !canDiscard) return;
  opt("edit").hidden = state === "failed";
  opt("cancel").dataset.local = canDiscard ? "1" : "0";
  opt("cancel").querySelector("span").textContent = canDiscard ? L("Discard") : L("Cancel");
  menuFor = item;
  menu.hidden = false;
  const page = usable();
  const { offsetWidth: width, offsetHeight: height } = menu;
  menu.style.left = Math.max(8, Math.min(page.width - width - 8, x - width / 2)) + "px";
  menu.style.top = Math.max(8, Math.min(page.height - height - 8, y + 12)) + "px";
}

export function closeMenu() {
  const id = menu.contains(root.activeElement) && menuFor?.id;
  menuFor = null;
  menu.hidden = true;
  if (id) focusRow(id, "more");
}

function takeMenuItem() {
  const item = menuFor;
  closeMenu();
  return item;
}

const menuItems = () => [...menu.querySelectorAll("button")].filter(button => !button.hidden);

function pressMenuKey(event) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    event.preventDefault();
    const items = menuItems();
    items[(items.indexOf(root.activeElement) + step + items.length) % items.length].focus();
  } else if (event.key === "Tab") {
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
  }
}

// Holding a row and a secondary click both toggle its inline actions. Finished rows have none.

function toggleRowActions(id) {
  const item = findItem(id);
  if (!item || !isOpenState(stateOf(item))) return;
  actionsFor = actionsFor === id ? null : id;
  render();
}

function startPress({ target, pointerType, button, clientX, clientY }) {
  const row = target.closest(".row");
  isFinger = pointerType === "touch";
  if (!row || target.closest("button") || button > 0) return;
  const { id } = row.dataset;
  endPress();
  const open = () => {
    press = null;
    skipClick = true;
    toggleRowActions(id);
  };
  press = { x: clientX, y: clientY, timer: setTimeout(open, LONG_PRESS) };
}

function endPress() {
  clearTimeout(press?.timer);
  press = null;
}

function openWithRightButton(event) {
  const row = event.target.closest(".row");
  if (!row) return;
  event.preventDefault();
  if (isFinger && event.pointerType !== "mouse") return; // Android's own long press: ours is on its way, or has been
  endPress();
  toggleRowActions(row.dataset.id);
}

export function setUpMenu() {
  menu.addEventListener("keydown", pressMenuKey);
  list.addEventListener("pointerdown", startPress);
  list.addEventListener("pointermove", ({ clientX, clientY }) => {
    if (press && Math.hypot(clientX - press.x, clientY - press.y) > SLACK) endPress();
  });
  for (const type of ["pointerup", "pointercancel", "scroll"]) list.addEventListener(type, endPress);
  list.addEventListener("contextmenu", openWithRightButton);
  const closeOutside = event => {
    skipClick = !!menuFor && !event.composedPath().includes(menu);
    if (skipClick) closeMenu();
  };
  document.addEventListener("pointerdown", closeOutside, true);
  opt("edit").addEventListener("click", () => {
    const item = takeMenuItem();
    if (item) compose(null, { item, from: "queue" });
  });
  opt("cancel").addEventListener("click", () => {
    const item = takeMenuItem();
    if (!item) return;
    if (opt("cancel").dataset.local === "1") discardMedia(item);
    else cancel(item, stateOf(item) === "working");
  });
}
