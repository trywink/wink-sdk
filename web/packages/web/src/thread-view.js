// A conversation as it is drawn: what was said, in the order it was said.
import { c } from "./config.js";
import { discardable } from "./discard.js";
import { SPINNER, icon } from "./icons.js";
import { receiptOf } from "./list.js";
import { markdownHTML } from "./markdown-view.js";
import { plainWords } from "./markdown.js";
import { connectionHelp } from "./markup.js";
import { talkVoice } from "./panels.js";
import { reasonOf } from "./reasons.js";
import { capNotice } from "./refusals.js";
import { mediaRejected } from "./refused.js";
import { retryableReply } from "./retry.js";
import { thumbOf } from "./row-thumb.js";
import { kindOf, subtitleOf } from "./row-words.js";
import { canQueueReply, cannotReply, lost } from "./signals.js";
import { openQuestion, picked, sayingTo } from "./talk.js";
import { activityText, heldText, stateOf, stuck } from "./tasks.js";
import { L, capitalized, esc } from "./text.js";
import { offerRetries } from "./thread-actions.js";
import { answered, messagesOf } from "./threads.js";
import { closedByEntries, timeline } from "./timeline.js";
import { canPreview, previewButton } from "./viewer.js";

// Whether a task failed and can still be tried again from its conversation.
export const failedTask = task => ["failed", "discarded"].includes(stateOf(task)) && !task.closed && !task.withdrawn && !task.retried;

// The whole conversation of a task.
export function talkHTML(task) {
  const said = timeline(task);
  const closed = closedByEntries(task);
  for (const { answer } of said) if (answer) closed.add(answer.item.id);
  const told = failuresTold(task, said);
  const working = workingIDs(task);
  const last = said.at(-1)?.entry;
  const step = last?.kind === "step" && last.text && working.has(last.about || task.id) ? last : null;
  const lines = said.map(({ entry, message, answer }) => {
    if (answer) return answerHTML(task, answer);
    if (entry && entry === step) return workingHTML(plainWords(entry.text));
    return message ? messageHTML(task, message, { told, closed }) : entryHTML(task, entry);
  });
  if (canQueueReply(task.ch) && !task.closed && !mediaRejected(task)) lines.push(stepHTML(L("Offline")));
  else if (working.size && !step) lines.push(workingHTML(capitalized(L("the agent is working"))));
  const html = [rootHTML(task), ...lines, endingHTML(task, closed), taskActions(task)].join("");
  offerRetries(task, html);
  return html;
}

// Only a working receipt means work is in progress. A question waits for the user.
function workingIDs(task) {
  if (lost(task.ch) || openQuestion(task)) return new Set();
  const active = item => stateOf(item) === "working" && receiptOf(item)?.state === "working";
  return new Set([task, ...messagesOf(task)].filter(active).map(item => item.id));
}

const workingHTML = text => `<div class="stp" role="status"><span class="spin">${SPINNER}</span><span>${esc(text)}</span></div>`;

// The messages whose failure is told in the thread, which is not told again under them.
function failuresTold(task, said) {
  const told = new Set();
  for (const { entry, answer } of said) {
    if (answer?.receipt.state === "failed") told.add(answer.item.id);
    if (entry?.kind === "reason") told.add(entry.about || task.id);
  }
  return told;
}

// Its lines.

function rootHTML(task) {
  const from = task.outside ? `<small class="from">${esc(capitalized(L("from %@", task.from || "")))}</small>` : "";
  const words = esc((task.text || "").trim() || kindOf(task));
  return `<div class="root">${previewButton(task, thumbOf(task))}<div class="rt"><p>${words}</p>${from}</div></div>`;
}

const stepHTML = (text, kind = "") => `<div class="stp${kind}"><i></i><span>${esc(text)}</span></div>`;

const agentHTML = text => `<div class="msg ag"><div class="bub">${markdownHTML(text)}</div></div>`;

function failureHTML(text) {
  const bubble = text ? `<div class="bub">${markdownHTML(text)}</div>` : "";
  return `<div class="msg ag ko"><div class="ask">${esc(L("Could not be completed"))}</div>${bubble}</div>`;
}

// The answer to the task, to copy or to reply to.
function replyHTML(text, entryID) {
  const source = entryID ? ` data-e="${esc(entryID)}"` : "";
  return (
    `<div class="msg rep"><div class="ask">${esc(L("Answer"))}</div><div class="bub">${markdownHTML(text)}</div>` +
    `<div class="acts"><button class="plain copy"${source}>${icon("copy", 18, undefined, 2.2)}<span>${esc(L("Copy"))}</span></button>` +
    `<button class="link" data-option="reply">${esc(L("Reply"))}</button></div></div>`
  );
}

function answerHTML(task, { item, receipt }) {
  if (receipt.state === "failed") return failureHTML(reasonOf(receipt));
  return item.id === task.id ? replyHTML(receipt.reply) : agentHTML(receipt.reply);
}

function entryHTML(task, entry) {
  switch (entry.kind) {
    case "step":
      return stepHTML(plainWords(entry.text));
    case "question":
      return questionHTML(task, entry);
    case "reason":
      return failureHTML(entry.text);
    case "reply":
      if (!entry.text) return "";
      return (entry.about || task.id) === task.id ? replyHTML(entry.text, entry.id) : agentHTML(entry.text);
    default:
      return agentHTML(entry.text);
  }
}

// How the task ended, when no entry says it.
function endingHTML(task, closed) {
  const state = stateOf(task);
  const reply = receiptOf(task)?.reply;
  const isTold = closed.has(task.id);
  if (state === "done" && reply && !isTold) return replyHTML(reply);
  const isUntoldFailure = (state === "failed" && !isTold) || state === "discarded";
  return isUntoldFailure ? stepHTML(subtitleOf(task, state), " ko") : "";
}

// A message of the user's.

function messageHTML(task, message, { told, closed }) {
  const status = messageStatus(task, message, told);
  const from = message.outside ? capitalized(L("from %@", message.from || "")) : "";
  const under = [from, capitalized(status)].filter(Boolean).join(" · ");
  const note = under ? `<small>${esc(under)}</small>` : "";
  const bubble = `<div class="bub">${messageMedia(message)}${esc(message.text || "")}</div>`;
  const html = `<div class="msg me">${bubble}${note}${messageActions(task, message)}</div>`;
  // Its reply under it, when no entry says it.
  const receipt = receiptOf(message);
  const hasOwnReply = !c.sealed(task.ch) && !closed.has(message.id) && receipt?.state === "done" && receipt.reply;
  return hasOwnReply ? html + agentHTML(receipt.reply) : html;
}

function messageMedia(message) {
  if (canPreview(message)) return previewButton(message, thumbOf(message));
  const hasMedia = message.media && message.media !== "text";
  return hasMedia ? `<span class="kd">${esc(kindOf(message))}</span>` : "";
}

function messageStatus(task, message, told) {
  const state = stateOf(message);
  const receipt = receiptOf(message);
  const name = c.agentName(task.ch);
  const hasProblem = message.closed || message.mediaError || message.tooLong || (message.refusedAs && !receipt) || stuck(message);
  if (hasProblem) return subtitleOf(message, state);
  if (state === "failed" && told.has(message.id)) return "";
  const notice = capNotice(message);
  if (notice) return notice;
  if (state === "toSend") return activityText(message) || L("Queued");
  if (state === "working") return receipt?.state === "working" ? L("%@ has it", receipt.by || name) : heldText(name);
  return state === "done" ? L("Handled") : L("Could not be completed");
}

function messageActions(task, message) {
  if (discardable(message).length)
    return `<button class="link" data-option="discard" data-media-id="${esc(message.id)}">${esc(L("Discard"))}</button>`;
  if (stateOf(message) !== "failed") return "";
  const canRetry = retryableReply(message) && !talkVoice() && !sayingTo(task);
  const retrySlot = canRetry ? `<span hidden data-retry-reply="${esc(message.id)}" data-offline="${lost(message.ch)}"></span>` : "";
  // Its task never got there: there is no conversation to repeat it in until the task goes.
  const isTaskMissing = task.error && !receiptOf(task) && failedTask(task) && !mediaRejected(task);
  const waitsForTask = isTaskMissing && !message.closed && !message.resend;
  return retrySlot + (waitsForTask ? `<small>${esc(L("Retry the original task first."))}</small>` : "");
}

// What can be done with a task that failed, in its conversation: the same as in its row of the queue.
function taskActions(task) {
  if (!failedTask(task) || talkVoice() || sayingTo(task)) return "";
  const button = (option, label) => `<button class="outline" data-option="${option}">${esc(label)}</button>`;
  let main = "";
  if (!mediaRejected(task)) {
    if (lost(task.ch)) main = connectionHelp("connections");
    else main = task.resend ? button("resend", L("Send again")) : button("retry", L("Retry"));
  }
  const actions = main + (discardable(task).length ? button("discard", L("Discard")) : "");
  return actions && `<div class="again">${actions}</div>`;
}

// A question of the agent's.

function questionHTML(task, question) {
  const isOpen = !answered(task, question);
  const options = Array.isArray(question.options) ? question.options.map(String) : [];
  const chosen = isOpen ? picked[question.id] || new Set() : chosenIn(task, question, options);
  const tag = question.header ? `<span class="tag">${esc(question.header)}</span>` : "";
  const list = options.length ? optionsHTML(task, question, { options, chosen, isOpen }) : "";
  return `<div class="msg ag q${isOpen ? " open" : ""}"><div class="bub">${tag}${markdownHTML(question.text)}${list}</div></div>`;
}

// What the answer that was sent chose, by its number or, with several, by its words.
function chosenIn(task, { id }, options) {
  const reply = messagesOf(task).find(({ answers }) => answers === id);
  if (!reply) return new Set();
  if (reply.option != null) return new Set([reply.option]);
  const words = (reply.text || "").split(", ");
  return new Set(options.map((_, index) => index).filter(index => words.includes(options[index])));
}

function optionsHTML(task, { id, multiple }, { options, chosen, isOpen }) {
  const buttons = options.map((option, index) => {
    const isOn = chosen.has(index);
    const look = isOn ? (isOpen ? " on" : " chosen") : "";
    const role = multiple ? ` role="checkbox" aria-checked="${isOn}"` : "";
    const check = multiple ? `<span class="ck">${isOn ? icon("check", 12, undefined, 3) : ""}</span>` : "";
    return (
      `<button class="opt${look}" data-option="talk-option" data-q="${esc(id)}" data-i="${index}"` +
      `${isOpen ? "" : " disabled"}${role}>${check}${esc(option)}</button>`
    );
  });
  const send = multiple && isOpen ? sendHTML(task, id, chosen.size > 0) : "";
  return `<div class="opts">${buttons.join("")}${send}</div>`;
}

function sendHTML(task, questionID, hasChosen) {
  if (lost(task.ch) && cannotReply(task.ch)) return connectionHelp("answer-help");
  return (
    `<button class="primary" data-option="talk-answer" data-q="${esc(questionID)}"${hasChosen ? "" : " disabled"}>` +
    `${icon("send", 18, undefined, 2.2)}<span>${esc(L("Send"))}</span></button>`
  );
}
