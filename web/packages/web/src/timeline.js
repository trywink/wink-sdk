// A conversation in the order it was said: the instruction, then the agent's entries (by id: they only go up) and the
// user's messages (by when they were made) merged by time; a reply after what it closes, an answer after its question.
import { c } from "./config.js";
import { timeOf } from "./ids.js";
import { receiptOf } from "./list.js";
import { reasonOf } from "./reasons.js";
import { entriesOf, messagesOf } from "./threads.js";

const idTime = id => timeOf(id || "") || 0;

// The ids of what the entries say how it ended, so that their receipts are not drawn again.
export const closedByEntries = task =>
  new Set(
    entriesOf(task)
      .filter(({ kind }) => kind === "reply" || kind === "reason")
      .map(({ about }) => about || task.id),
  );

// What was said: { entry }, { message } or { answer }, what a receipt says and no entry does.
export function timeline(task) {
  const entries = entriesOf(task)
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const messages = messagesOf(task)
    .slice()
    .sort((a, b) => (a.at || 0) - (b.at || 0));
  const times = timesOf(entries, messages);
  const said = merged(entries, messages, times);
  if (!c.sealed(task.ch)) return said;
  const closed = closedByEntries(task);
  for (const item of [task, ...messages]) {
    const receipt = receiptOf(item);
    if (receipt && !closed.has(item.id) && saysHowItEnded(receipt)) insertAnswer(said, item, receipt, times);
  }
  return withoutRepeatedSteps(said);
}

const saysHowItEnded = receipt => !!((receipt.state === "done" && receipt.reply) || (receipt.state === "failed" && reasonOf(receipt)));

// When each was said, moved forward where it would come before what it answers or before the one that precedes it.
function timesOf(entries, messages) {
  const entryTimes = new Map(entries.map(({ id, at }) => [id, Date.parse(at) || idTime(id)]));
  const messageTimes = new Map(messages.map(({ id, at }) => [id, at || idTime(id)]));
  // Twice, because moving one side can leave the other behind.
  for (let pass = 0; pass < 2; pass++) {
    moveForward(messages, messageTimes, ({ answers }) => entryTimes.get(answers));
    moveForward(entries, entryTimes, ({ about }) => messageTimes.get(about));
  }
  return { entries: entryTimes, messages: messageTimes };
}

function moveForward(items, times, timeBefore) {
  let last = 0;
  for (const item of items) {
    const before = timeBefore(item);
    last = Math.max(times.get(item.id), last, before == null ? 0 : before + 1);
    times.set(item.id, last);
  }
}

function merged(entries, messages, times) {
  const said = [];
  let nextEntry = 0;
  let nextMessage = 0;
  while (nextEntry < entries.length || nextMessage < messages.length) {
    const entry = entries[nextEntry];
    const message = messages[nextMessage];
    if (!message || (entry && times.entries.get(entry.id) <= times.messages.get(message.id))) {
      said.push({ entry });
      nextEntry++;
    } else {
      said.push({ message });
      nextMessage++;
    }
  }
  return said;
}

function insertAnswer(said, item, receipt, times) {
  const time = Math.max(Date.parse(receipt.at), times.messages.get(item.id) || 0);
  const timeSaid = ({ entry, message, answer }) => {
    if (answer) return answer.time;
    return entry ? times.entries.get(entry.id) : times.messages.get(message.id);
  };
  const position = said.findIndex(line => timeSaid(line) > time);
  said.splice(position < 0 ? said.length : position, 0, { answer: { item, receipt, time } });
}

// A step said at once of several tasks is drawn once.
function withoutRepeatedSteps(said) {
  let run = null;
  return said.filter(({ entry }) => {
    if (entry?.kind !== "step") {
      run = null;
      return true;
    }
    const { at, text, about } = entry;
    if (run && run.at === at && run.text === text && !run.ids.has(about)) {
      run.ids.add(about);
      return false;
    }
    run = { at, text, ids: new Set([about]) };
    return true;
  });
}
