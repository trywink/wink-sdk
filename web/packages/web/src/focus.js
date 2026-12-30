// The focus. It goes into a panel as it opens, stays in it while it covers the page, and goes back to what
// opened it as it closes. The card and a conversation take it to their field by themselves.
import { composing, editing, leaving } from "./card.js";
import { connections } from "./connections.js";
import { settle } from "./discard.js";
import { bar, card, dock, list, mark, question, queueBox, replyCard, root, scrim } from "./dom.js";
import { showingQueue } from "./inbox.js";
import { open } from "./mark.js";
import { menuFor } from "./menu.js";
import { attached, pageFree } from "./panels.js";
import { replying } from "./talk.js";
import { viewer, viewing } from "./viewer.js";
import { hiddenNow } from "./visibility.js";
import { picking } from "./zone.js";

const STOPS = 'button,textarea,input,select,a[href],audio,video,[tabindex="0"]';

// The panel that has the focus, the id of the task it shows, and the bar's button it came from.
let focusedPanel = null;
let focusedID = null;
let openedFrom = null;

export function panelBox() {
  if (composing && !leaving) return card;
  if (replying) return replyCard;
  return showingQueue ? queueBox : null;
}

// Focuses a row of the Inbox, or a button of it. `isStill`: the list was drawn again under the focus, and stays where the
// person has it.
export function focusRow(id, option, isStill = false) {
  const row = [...list.querySelectorAll(".row")].find(row => row.dataset.id === id);
  const button = option && row?.querySelector(`[data-option="${option}"]`);
  const target = button || row?.querySelector("b");
  (target || queueBox).focus({ preventScroll: isStill || !target });
}

// `focused`: what had it before the panels were drawn.
export function settleFocus(focused) {
  const panel = panelBox();
  const lastPanel = focusedPanel;
  const lastID = focusedID;
  focusedPanel = panel;
  focusedID = (composing ? editing : replying)?.id;
  if (panel) panel.setAttribute("aria-modal", String(!pageFree()));
  if (panel === lastPanel) return;
  if (!lastPanel) openedFrom = focused && bar.contains(focused) ? focused : null;
  if (panel === queueBox) {
    if (lastPanel && lastID) focusRow(lastID);
    else queueBox.focus({ preventScroll: true });
    return;
  }
  // Not when the page has it: a card beside its bar leaves it free to.
  const wasInside = lastPanel?.contains(focused) || [null, document.body].includes(document.activeElement);
  if (panel || !wasInside) return;
  const canGoBack = openedFrom && open && !openedFrom.hidden;
  (canGoBack ? openedFrom : mark).focus({ preventScroll: true });
}

// What Tab goes round.
function tabBoxes() {
  if (settle) return [question];
  if (viewing) return [viewer];
  return attached() ? [dock, panelBox()] : [panelBox()];
}

// Tab goes round what is seen of the overlay while the page behind takes nothing.
function pressTab(event) {
  if (event.key !== "Tab" || event.altKey || event.metaKey || event.ctrlKey) return;
  const isElsewhere = hiddenNow || connections.open || picking() || menuFor;
  const isPageFree = !settle && !viewing && scrim.hidden;
  if (isElsewhere || isPageFree) return;
  const boxes = tabBoxes();
  const stops = boxes
    .flatMap(box => [...box.querySelectorAll(STOPS)])
    .filter(element => !element.disabled && element.checkVisibility({ visibilityProperty: true }));
  if (!stops.length) return;
  const index = stops.indexOf(root.activeElement);
  const last = stops.length - 1;
  // On the panel itself, as it opens, Tab goes on to its first control by itself.
  if (index < 0 && boxes.includes(root.activeElement) && !event.shiftKey) return;
  const isAtEnd = index < 0 || index === (event.shiftKey ? 0 : last);
  if (!isAtEnd) return;
  event.preventDefault();
  stops[event.shiftKey ? last : 0].focus();
}

export function setUpFocus() {
  addEventListener("keydown", pressTab, true);
}
