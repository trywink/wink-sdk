// A row of the Inbox: its picture, its words and its buttons.
import { c } from "./config.js";
import { discardable } from "./discard.js";
import { awaitedQuestion, hasSettled, pendingOf } from "./follow-ups.js";
import { SPINNER, icon } from "./icons.js";
import { receiptOf } from "./list.js";
import { connectionHelp } from "./markup.js";
import { actionsFor } from "./menu.js";
import { capNotice } from "./refusals.js";
import { mediaRejected } from "./refused.js";
import { thumbOf } from "./row-thumb.js";
import { inboxTitle, pendingSubtitle, subtitleOf } from "./row-words.js";
import { lightWords, lost, shown } from "./signals.js";
import { activityOf, shownState, stateOf, stuck } from "./tasks.js";
import { L, esc } from "./text.js";
import { canPreview, previewButton } from "./viewer.js";
import { due } from "./waiting.js";

const SPIN = `<span class="spin">${SPINNER}</span>`;
// The limits that a paid plan raises.
const PLAN_LIMITS = ["month", "recordings", "weekly_text", "weekly_media"];
// The mark of how one ended.
const ENDINGS = {
  done: { look: "ok", glyph: "check", words: "Handled" },
  failed: { look: "ko", glyph: "alert", words: "Could not be completed" },
  discarded: { look: "ko", glyph: "alert", words: "Could not be completed" },
};

const buttonHTML = (look, option, words) => `<button class="${look}" data-option="${option}">${esc(words)}</button>`;

const endingMark = ({ look, glyph }) => `<span class="fx ${look}">${icon(glyph, 10, undefined, 3)}</span>`;

// `state`: as the queue shows it. `isFollowUp`: whether it is in Follow-ups.
export function rowOf(task, state, isFollowUp = false) {
  const row = factsFor(task, state, isFollowUp);
  const action = actionHTML(row);
  const discard = discardHTML(row);
  const isBeside = !action;
  const more = row.isOpen ? moreHTML() : "";
  return (
    `<div class="row ${state}" data-id="${esc(task.id)}"><div class="main">${leadHTML(row)}` +
    `<div class="tx"><b role="button" tabindex="0">${esc(inboxTitle(task))}</b>${smallHTML(row)}</div>` +
    `${isBeside ? discard : action}</div>` +
    `${progressHTML(row)}${isBeside ? "" : under(discard)}${rowActionsHTML(row)}${more}</div>`
  );
}

function factsFor(task, state, isFollowUp) {
  const isWaitingForAgent = !task.resend && !mediaRejected(task) && isFollowUp && state !== "working";
  const pending = isWaitingForAgent ? pendingOf(task) : undefined;
  const question = awaitedQuestion(task);
  // The one whose limits count: the message that waits or, without one, the task.
  const limited = pending || task;
  return {
    task,
    state,
    isFollowUp,
    pending,
    limited,
    question,
    isAsking: !!question,
    isOpen: state === "toSend" || state === "working",
    hasFailed: state === "failed" || state === "discarded",
    canUpgrade: PLAN_LIMITS.includes(limited.cap) && !!capNotice(limited),
  };
}

function smallHTML({ task, state, pending, question, canUpgrade }) {
  const words = pending ? pendingSubtitle(pending, question) : subtitleOf(task, state);
  return `<small${canUpgrade ? ' class="renewal"' : ""}>${esc(words)}</small>`;
}

// What it starts with: what it carries, how it ended, or the circle to tick it.

function leadHTML(row) {
  const { task, state, isFollowUp, pending, isAsking } = row;
  if (isAsking) return `<span class="circle ask">?</span>`;
  const ending = pending ? undefined : ENDINGS[state];
  if (isFollowUp && hasSettled(task)) return tickHTML(ending);
  const lead = pictureHTML(task, ending);
  return canPreview(task) ? previewButton(task, lead) : lead;
}

// How it ended: over what it carries, which still opens, or alone.
function pictureHTML(task, ending) {
  if (!ending) return thumbOf(task);
  if (canPreview(task)) return thumbOf(task) + endingMark(ending);
  return `<span class="circle ${ending.look}">${icon(ending.glyph, 18, undefined, 2.5)}</span>`;
}

// In Follow-ups, an empty circle to tick what the agent is done with. A mini ✓ (green) or «!» (pink) on its corner says how
// it ended.
function tickHTML(ending) {
  const label = esc(L("Mark as resolved") + " · " + L(ending.words));
  return `<button class="circle fu" data-option="resolve-follow-up" aria-label="${label}" title="${label}">${endingMark(ending)}</button>`;
}

// What can be done with it, or what it is at.

function actionHTML(row) {
  const { task, state, pending, isAsking, canUpgrade } = row;
  if (canUpgrade) return buttonHTML("link", "upgrade", L("Upgrade"));
  if (needsConnection(row)) return connectionHelp("connections");
  if (isAsking) return ""; // it waits for the user
  if (pending) return stateOf(pending) !== "toSend" && isIdle(pending) ? lampHTML(task) : SPIN;
  if (state === "toSend") return canGo(task) && !stuck(task) ? buttonHTML("go", "send-now", L("Send")) : "";
  if (state === "working") return isIdle(task) ? lampHTML(task) : SPIN;
  if (state === "done") return receiptOf(task)?.reply ? buttonHTML("link", "view-reply", L("View")) : "";
  if (mediaRejected(task) || task.closed) return "";
  return task.resend ? buttonHTML("outline", "resend", L("Send again")) : buttonHTML("outline", "retry", L("Retry"));
}

const canGo = task => !task.capacity && due(task);

function needsConnection({ task, state, pending, limited, hasFailed }) {
  if (!lost(limited.ch)) return false;
  const waitsToGo = (state === "toSend" && canGo(task)) || (pending && shownState(pending) === "toSend");
  return waitsToGo || (hasFailed && !mediaRejected(task) && !task.closed);
}

// Taken in by the computer and no agent on it: the light's colour instead of the spinner and the moving bar: received is
// not yet being worked on.
const isIdle = item => shown().light !== "attended" && !activityOf(item) && receiptOf(item)?.state !== "working";

function lampHTML(task) {
  const { light } = shown();
  const words = esc(lightWords(light));
  return `<span class="lamp ${light}${c.sealed(task.ch) ? " sealed" : ""}" role="img" aria-label="${words}" title="${words}"></span>`;
}

// Under it.

const progressHTML = ({ task, state, isAsking }) =>
  state === "working" && !isAsking && !isIdle(task) ? `<div class="prog"><i></i></div>` : "";

// One that waits is cancelled instead.
function discardHTML({ task, state }) {
  const canDiscard = state !== "toSend" && !activityOf(task) && discardable(task).length > 0;
  return canDiscard ? buttonHTML("outline", "discard", L("Discard")) : "";
}

const under = button => button && `<div style="display:flex;justify-content:flex-end;margin-top:8px">${button}</div>`;

function rowActionsHTML({ task, isOpen }) {
  if (!isOpen || actionsFor !== task.id) return "";
  const button = (option, glyph, words) =>
    `<button data-option="${option}">${icon(glyph, 18, undefined, 2.2)}<span>${esc(words)}</span></button>`;
  return `<div class="rowacts">${button("row-edit", "draw", L("Edit"))}${button("row-cancel", "close", L("Cancel"))}</div>`;
}

function moreHTML() {
  const label = esc(L("Edit") + " · " + L("Cancel"));
  const dots = [5, 12, 19].map(x => `<circle cx="${x}" cy="12" r="2"/>`).join("");
  return (
    `<button class="more" data-option="more" aria-haspopup="menu" aria-label="${label}">` +
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">${dots}</svg></button>`
  );
}
