// The queue: to send, in progress, done; each row to send now, see the reply, or retry.
import { compose, composing, editing, inThread, isDrawingCard, resumeDrawing, sending } from "./card.js";
import { c } from "./config.js";
import { openConnections } from "./connections.js";
import { discardMedia } from "./discard.js";
import { list, opt, queueBox, root, scrim } from "./dom.js";
import { drawing } from "./draw.js";
import { drawings, savingDrawing } from "./drawing-drafts.js";
import { focusRow } from "./focus.js";
import { pendingOf, queueView, resolveFollowUp } from "./follow-ups.js";
import { resend } from "./identity.js";
import { renderStatus } from "./inbox-status.js";
import { mine } from "./list.js";
import { foldBar, openBar } from "./mark.js";
import { closeMenu, closeRowActions, menuTookClick, openMenuAt } from "./menu.js";
import { drawIn } from "./page-policy.js";
import { anchor, closePanels, foldAll, hangFrom, panelOpen, refitTabs, talkVoice, veil } from "./panels.js";
import { recording } from "./record.js";
import { render, update } from "./render.js";
import { retry } from "./retry.js";
import { thumbOf } from "./row-thumb.js";
import { rowOf } from "./rows.js";
import { factsOf, unavailable } from "./signals.js";
import { refresh } from "./sync.js";
import { cancel } from "./take-back.js";
import { keepSay, leaveTalk, replying, talkTo } from "./talk.js";
import { groups, shownState, stateOf } from "./tasks.js";
import { L, esc } from "./text.js";
import { prefersStill } from "./theme.js";
import { refreshInboxUsage } from "./usage.js";
import { openViewer } from "./viewer.js";
import { cancelVoiceRequest, stopVoice, voice } from "./voice.js";
import { sendNow } from "./waiting.js";

const TAB_WORDS = { all: "All · %lld", toSend: "To send · %lld", working: "In progress · %lld" };

export let showingQueue = false;
export let tab = "all";
// The list as it was last drawn, and what was in Follow-ups then.
let drawnQueue = "";
let followUpsSeen = null;

export function openInbox() {
  showingQueue = true;
}

export function closeInbox() {
  showingQueue = false;
}

// Drawing it.

export function renderQueue() {
  const isShown = showingQueue && !replying;
  const appeared = isShown && !queueBox.classList.contains("shown");
  if (!isShown) closeRowActions();
  queueBox.classList.toggle("shown", isShown);
  const { pairing, deviceID } = factsOf(c.channel());
  refreshInboxUsage(c.channel(), isShown && pairing === "paired" ? deviceID : null);
  veil();
  if (!isShown) {
    drawnQueue = "";
    return;
  }
  renderStatus();
  renderTabs();
  renderList();
  // Also on the way back from a conversation. A redraw within the Inbox never starts a round.
  if (appeared) refresh();
}

function renderTabs() {
  const { toSend, working, done } = groups();
  const counts = {
    all: toSend.length + working.length + done.length + drawings().length,
    toSend: toSend.length,
    // Too those over whose conversation has a reply of the user's the agent has not finished (just sent or with the
    // agent).
    working: working.length + done.filter(task => pendingOf(task)).length,
  };
  for (const button of root.querySelectorAll(".seg button")) {
    const name = button.dataset.tab;
    const words = L(TAB_WORDS[name], counts[name]);
    const label = button.querySelector(".lab");
    const html = tabHTML(words);
    if (label.innerHTML !== html) drawIn(label, html);
    button.setAttribute("aria-label", words);
    button.classList.toggle("on", name === tab);
    button.setAttribute("aria-selected", name === tab);
  }
}

// The name and its count apart, so the count can go under it where there is no room (fitTabs).
function tabHTML(words) {
  const end = words.lastIndexOf(" · ");
  if (end < 0) return esc(words);
  return `${esc(words.slice(0, end))}<span class="n"><i> · </i>${esc(words.slice(end + 3))}</span>`;
}

// Drawn again only when something changed (the spinners and bars keep turning).
function renderList() {
  const view = queueView();
  const html = listHTML(view) || `<div class="empty">${esc(L("Nothing in the queue"))}</div>`;
  if (html === drawnQueue) return;
  const focused = list.contains(root.activeElement) ? root.activeElement : null;
  const id = focused?.closest(".row")?.dataset.id;
  drawIn(list, html);
  drawnQueue = html;
  if (id) focusRow(id, focused.dataset.option, true);
  fadeMoved(new Set(view.talk.map(task => task.id)));
}

// «Follow-ups» first, in «All» and (those in progress) in «In progress», where the titles show only beside it.
function listHTML({ talk, toSend, working, done }) {
  const followUps = tab === "working" ? talk.filter(task => shownState(task) === "working" || pendingOf(task)) : talk;
  const sections = [
    { tabs: ["all", "working"], title: L("Follow-ups"), tasks: followUps, isFollowUp: true },
    { tabs: ["all", "toSend"], title: L("To send"), tasks: toSend },
    { tabs: ["all", "working"], title: L("In progress"), tasks: working },
    { tabs: ["all"], title: L("Done"), tasks: done },
  ];
  const hasTitles = tab === "all" || (tab === "working" && followUps.length > 0);
  const sectionHTML = ({ title, tasks, isFollowUp = false }) => {
    const rows = tasks.map(task => rowOf(task, shownState(task), isFollowUp));
    return (hasTitles ? `<div class="sec">${esc(title)}</div>` : "") + rows.join("");
  };
  return (
    draftRows() +
    sections
      .filter(({ tabs, tasks }) => tasks.length && tabs.includes(tab))
      .map(sectionHTML)
      .join("")
  );
}

function draftRows() {
  const items = tab === "all" ? drawings() : [];
  if (!items.length) return "";
  const rows = items.map(({ key, pending, words, temporary }, index) => {
    const title = words.trim() || L("Drawing %lld", index + 1);
    const thumb = thumbOf({ media: pending.kind, thumb: pending.thumb });
    const status = temporary ? L("Only in this tab") : savingDrawing(key) ? L("Saving draft…") : "";
    const warning = status ? `<small>${esc(status)}</small>` : "";
    return `<div class="row draft" data-option="saved-drawing" data-id="${esc(key)}"><div class="main">${thumb}<div class="tx"><b role="button" tabindex="0" title="${esc(L("Resume this draft"))}">${esc(title)}</b>${warning}</div></div></div>`;
  });
  return `<div class="sec">${esc(L("Drafts"))}</div>` + rows.join("");
}

// One that moved in or out of Follow-ups fades in where it lands.
function fadeMoved(followUps) {
  if (followUpsSeen && !prefersStill())
    for (const row of list.querySelectorAll(".row")) {
      const hasMoved = followUps.has(row.dataset.id) !== followUpsSeen.has(row.dataset.id);
      if (hasMoved) row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    }
  followUpsSeen = followUps;
}

// Using it.

// Its button again closes it.
function toggleInbox() {
  const isOpen = anchor === "queue" && panelOpen();
  closePanels();
  if (!isOpen) {
    openInbox();
    hangFrom("queue");
    openBar();
  }
  update();
}

// A row still to send opens in the card, to change and send; any other, in its conversation.
function openRow(task) {
  if (shownState(task) === "toSend") compose(null, { item: task, from: "queue" });
  else talkTo(task, { from: "queue" });
}

function pressRow(event) {
  const button = event.target.closest("[data-option]");
  const row = event.target.closest(".row");
  if (row?.classList.contains("draft")) return resumeDrawing(row.dataset.id);
  const task = row && mine().find(({ id }) => id === row.dataset.id);
  if (menuTookClick() || !task) return;
  if (button) pressRowButton(button, { task, row, event });
  else openRow(task);
}

function pressRowButton(button, { task, row, event }) {
  const { option } = button.dataset;
  const needsConnection = ["send-now", "retry", "resend"].includes(option) && unavailable(task.ch);
  if (option === "connections" || needsConnection) {
    openConnections(event, true);
    return;
  }
  switch (option) {
    case "view-attachment":
      openViewer(task);
      break;
    case "more":
      openMenuAt(row, button);
      break;
    case "resolve-follow-up":
      resolveFollowUp(task, row);
      break;
    case "upgrade":
      window.open("https://trywink.dev/", "_blank", "noopener,noreferrer");
      break;
    case "row-edit":
      closeRowActions();
      compose(null, { item: task, from: "queue" });
      break;
    case "row-cancel":
      closeRowActions();
      render();
      cancel(task, stateOf(task) === "working");
      break;
    case "send-now":
      sendNow(task);
      break;
    case "view-reply":
      talkTo(task, { from: "queue" });
      break;
    case "discard":
      discardMedia(task);
      break;
    case "resend":
      resend(task);
      break;
    case "retry":
      if (!task.resend) retry(task);
  }
}

// By keyboard: Enter or Space on the title opens the row, as a tap does.
function pressRowKey(event) {
  if (!["Enter", " "].includes(event.key) || !event.target.matches(".row b")) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) event.target.click();
}

// A tap outside the queue (or a reply from it) and the bar closes it and folds the bar; it does not reach the page. An open
// draft is parked instead of discarded.
function pressOutside(event) {
  event.stopPropagation();
  event.preventDefault();
  if (menuTookClick()) return; // that tap only closed the row's menu
  if (composing) {
    leaveCard();
    return;
  }
  cancelVoiceRequest();
  // It stops and stays in the conversation.
  if (talkVoice()) {
    stopVoice(true, true);
    return;
  }
  keepSay();
  leaveTalk();
  closeInbox();
  hangFrom(null);
  foldBar();
  update();
}

// An edit, a card for a conversation, a recording or a drawing stays when the page is tapped or moved: only its own ✕
// closes it.
export const cardStays = () => !!(sending || editing || recording || (!isDrawingCard() && (inThread || drawing)));

// A note being said stops, to be heard.
function leaveCard() {
  if (voice) {
    if (voice.ended == null) stopVoice(true, true);
    return;
  }
  if (!cardStays()) foldAll();
}

export function setUpInbox() {
  // WebKit can load Inter without firing a FontFaceSet loadingdone event.
  for (const face of document.fonts ?? []) {
    if (face.family.replace(/"/g, "") === "Wink Inter" && face.status !== "loaded") {
      face.loaded.then(
        () => requestAnimationFrame(refitTabs),
        () => {},
      );
    }
  }
  opt("queue").addEventListener("click", toggleInbox);
  opt("close-queue").addEventListener("click", () => {
    closeInbox();
    closeMenu();
    update();
  });
  for (const button of root.querySelectorAll(".seg button"))
    button.addEventListener("click", () => {
      tab = button.dataset.tab;
      render();
    });
  list.addEventListener("click", pressRow);
  list.addEventListener("keydown", pressRowKey);
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "contextmenu"])
    scrim.addEventListener(type, event => event.stopPropagation(), { passive: true });
  scrim.addEventListener("click", pressOutside);
}
