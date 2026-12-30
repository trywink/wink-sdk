// What the buttons of a conversation do.
import { c } from "./config.js";
import { openConnections } from "./connections.js";
import { copy } from "./copy.js";
import { discardMedia } from "./discard.js";
import { $ } from "./dom.js";
import { resend } from "./identity.js";
import { receiptOf } from "./list.js";
import { connectionHelp } from "./markup.js";
import { drawIn } from "./page-policy.js";
import { talkVoice } from "./panels.js";
import { mediaRejected } from "./refused.js";
import { matchingReply, retry, retryFilesAvailable, retryableReply } from "./retry.js";
import { cannotReply, lost, unavailable } from "./signals.js";
import { store } from "./store.js";
import { picked, replying, say, sayHere, sayingTo } from "./talk.js";
import { drawnTalk, renderReply } from "./talk-view.js";
import { L, esc } from "./text.js";
import { failedTask } from "./thread-view.js";
import { answered, entriesOf, messagesOf } from "./threads.js";

// «Retry» under a message that failed.

// The thread is drawn at once. The files that this browser keeps are looked at before a retry is offered, and again under
// the lock when it is pressed.
export function offerRetries(task, html) {
  if (html === drawnTalk || !html.includes("data-retry-reply=")) return;
  queueMicrotask(() => {
    if (replying !== task || drawnTalk !== html) return;
    for (const slot of $(".tl").querySelectorAll("[data-retry-reply]")) {
      offerRetry(task, slot).catch(() => {}); // Unreadable local files cannot be retried.
    }
  });
}

async function offerRetry(task, slot) {
  const id = slot.dataset.retryReply;
  const kept = await store.get(id);
  if (!slot.isConnected || replying?.id !== task.id || replying.ch !== task.ch) return;
  const message = messagesOf(task).find(message => message.id === id);
  if (!retryableReply(message) || !matchingReply(message, kept) || !retryFilesAvailable(message, kept, true)) return;
  const button = `<button class="outline" data-option="retry" data-media-id="${esc(id)}">${esc(L("Retry"))}</button>`;
  drawIn(slot, lost(task.ch) ? connectionHelp("connections") : button);
  slot.hidden = false;
}

// Each button.

const isBusy = task => task.ch !== c.channel() || talkVoice() || sayingTo(task);

// The message that a button is of, or the task itself.
const itemOf = (task, { dataset }) => (dataset.mediaId ? messagesOf(task).find(({ id }) => id === dataset.mediaId) : task);

async function copyReply(task, button) {
  const entry = button.dataset.e && entriesOf(task).find(({ id }) => id === button.dataset.e);
  const receipt = receiptOf(task);
  if (!entry && !receipt) return;
  const isCopied = await copy(entry ? entry.text : receipt.reply || "");
  if (!isCopied) return;
  const label = button.querySelector("span");
  label.textContent = L("Copied");
  setTimeout(() => {
    label.textContent = L("Copy");
  }, 1500);
}

function retryItem(task, button, event) {
  if (isBusy(task)) return;
  const item = itemOf(task, button);
  const canRetry = item === task ? failedTask(task) && !task.resend && !mediaRejected(task) : retryableReply(item);
  if (!canRetry) return;
  if (unavailable(task.ch)) openConnections(event, true);
  else if (item === task) repeatTask(task, retry);
  else retry(item);
}

function resendTask(task, event) {
  if (isBusy(task) || !failedTask(task) || !task.resend) return;
  if (unavailable(task.ch)) openConnections(event, true);
  else repeatTask(task, resend);
}

// The file check can wait behind another tab. A different conversation must not inherit this action.
function repeatTask(task, repeat) {
  const canStart = () => replying === task && !isBusy(task) && !unavailable(task.ch) && failedTask(task);
  repeat(task, { origin: task, canStart });
}

// An option sends at once (its label as the text); with several to pick, checks and «Send».
function pick(task, question, index, event) {
  const { id, multiple } = question;
  if (multiple) {
    picked[id] ||= new Set();
    if (!picked[id].delete(index)) picked[id].add(index);
    renderReply();
    return;
  }
  if (cannotReply(task.ch)) openConnections(event, true);
  else say({ root: task, words: String(question.options[index]), typed: false, answers: id, option: index });
}

async function sendPicked(task, { id, options }, event) {
  if (cannotReply(task.ch)) {
    openConnections(event, true);
    return;
  }
  const chosen = [...(picked[id] || [])].sort((a, b) => a - b);
  if (!chosen.length) return;
  const words = chosen.map(index => options[index]).join(", ");
  if (await say({ root: task, words, typed: false, answers: id })) delete picked[id];
}

async function press(event) {
  const button = event.target.closest("button");
  const task = replying;
  if (!button || !task) return;
  if (button.classList.contains("copy")) {
    await copyReply(task, button);
    return;
  }
  switch (button.dataset.option) {
    case "connections":
    case "answer-help":
      openConnections(event, true);
      return;
    case "retry":
      retryItem(task, button, event);
      return;
    case "discard": {
      const item = itemOf(task, button);
      if (item) await discardMedia(item);
      return;
    }
    case "resend":
      resendTask(task, event);
      return;
    case "reply":
      sayHere();
      return;
  }
  const question = entriesOf(task).find(({ id }) => id === button.dataset.q);
  if (!question || answered(task, question)) return;
  if (button.dataset.option === "talk-option") pick(task, question, Number(button.dataset.i), event);
  if (button.dataset.option === "talk-answer") await sendPicked(task, question, event);
}

export function setUpThreadActions() {
  $(".tl").addEventListener("click", press);
}
