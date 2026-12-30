// The words of a task: its title, what it carries and where it is.
import { c } from "./config.js";
import { receiptOf } from "./list.js";
import { firstWords, plainWords } from "./markdown.js";
import { reasonOf } from "./reasons.js";
import { capNotice, mediaProblem, refusedText } from "./refusals.js";
import { openQuestion } from "./talk.js";
import { activityOf, activityText, finishedAt, heldText, stateOf, stuck } from "./tasks.js";
import { L, ago, capitalized, clock } from "./text.js";

// The longest title that the agent can give a task.
const TITLE = { letters: 64, bytes: 256 };

// The agent's title for one that is done, else all its words: the row shows two lines.
export function inboxTitle(task) {
  const receipt = receiptOf(task);
  const title = receipt?.state === "done" ? receipt.title : null;
  if (isGoodTitle(title)) return title.trim();
  return (task.text || "").trim() || kindOf(task);
}

function isGoodTitle(title) {
  if (typeof title !== "string" || !title.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(title)) return false;
  return Array.from(title).length <= TITLE.letters && new TextEncoder().encode(title).length <= TITLE.bytes;
}

const firstLine = text => (text || "").trim().split("\n")[0];

export const titleOf = item => firstLine(item.text) || kindOf(item);

export function kindOf({ kind, media, dur, voiceDur }) {
  if (kind === "correction") return L("Correction");
  if (kind === "cancellation") return L("Cancellation");
  if (media === "video") return dur ? L("Video %@", clock(dur)) : L("Video");
  if (media === "voice") return dur ? L("Voice note %@", clock(dur)) : L("Voice note");
  if (media === "capture") return voiceDur ? L("Capture and voice note") : L("Capture");
  return L("Text");
}

// Under a task whose conversation has a message the agent has not finished: where that message is.
export function pendingSubtitle(message, question) {
  const notice = capNotice(message);
  if (notice) return notice;
  if (question) return asks(question);
  const name = c.agentName(message.ch);
  if (stateOf(message) === "toSend") return activityText(message) || capitalized(L("waiting for %@", name));
  const receipt = receiptOf(message);
  return receipt?.state === "working" ? receipt.step || capitalized(L("the agent is working")) : capitalized(heldText(name));
}

// «Capture · offline when created», «Video 0:12 · the agent is working», «Reply ready · 5 min ago»…
export function subtitleOf(item, state) {
  return closedSubtitle(item) || problemSubtitle(item, state) || stateSubtitle(item, state);
}

function closedSubtitle(item) {
  if (item.closed === "withdrawn") {
    const isCounted = item.countedChild || (item.counted && (item.thread || item.refersTo));
    return L(isCounted ? "Withdrawn · counted as a send" : "Withdrawn");
  }
  if (item.closed === "uncertain") return L("Delivery unconfirmed");
  if (item.resend === "badFile") return L("File unavailable");
  if (item.resend) return L("ID expired. Send again with a new ID.");
  return item.closed === "expired" ? L("Expired. Delivery unconfirmed.") : null;
}

function problemSubtitle(item, state) {
  const notice = capNotice(item);
  if (notice) return notice;
  const hasFailed = state === "failed" || item.editFailed;
  if (item.mediaError && hasFailed) return mediaProblem(item.mediaError);
  if (item.tooLong && hasFailed) return L("This message is too long to send.");
  return item.editFailed ? withKind(item, L("The change could not be sent")) : null;
}

function stateSubtitle(item, state) {
  const name = c.agentName(item.ch);
  if (state === "toSend") {
    if (item.capacity) return withKind(item, L("On hold · goes when another one ends"));
    if (stuck(item)) return L("Not sent yet after several attempts · still trying");
    return withKind(item, item.offline ? L("offline when created") : L("waiting for %@", name));
  }
  if (activityOf(item)) return withKind(item, activityText(item));
  const receipt = receiptOf(item);
  if (state === "working") {
    const question = openQuestion(item);
    if (question) return asks(question);
    const isStarted = receipt?.state === "working";
    return withKind(item, isStarted ? plainWords(receipt.step) || L("the agent is working") : heldText(name));
  }
  if (state === "done") return (receipt?.reply ? L("Reply ready") : L("Done, no reply")) + " · " + ago(Date.now() - finishedAt(item));
  if (state === "discarded") return L("Discarded");
  const isRefused = item.refusedAs && state === "failed" && !receipt;
  return (receipt && plainWords(reasonOf(receipt))) || (isRefused ? refusedText(item.refusedAs) : L("Could not be completed"));
}

const asks = question => L("Asks you: %@", firstWords(question.text));

// Its kind, where its title does not say it, and who it is from, before the status.
function withKind(item, status) {
  const hasWords = (item.text || "").trim();
  const from = item.outside ? L("from %@", item.from || "") : null;
  return capitalized([hasWords ? kindOf(item) : null, from, status].filter(Boolean).join(" · "));
}
