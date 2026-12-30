// «Follow-ups», the queue's first section: the tasks in progress or done with a conversation — a message of the user's in
// its thread, or a note or question of the agent's (steps alone do not count) — the latest activity first, one with an open
// question before the rest; each one there leaves its usual section.
import { mine, receiptOf } from "./list.js";
import { render } from "./render.js";
import { RESOLVED, readKept } from "./store.js";
import { openQuestion } from "./talk.js";
import { groups, hasEnded, receiptAt, stateOf } from "./tasks.js";
import { prefersStill } from "./theme.js";
import { entriesOf, messagesOf } from "./threads.js";

// What had been said in each one when it was ticked.
export let resolvedHeard;

const keyOf = ({ ch, id }) => ch + "/" + id;

// Whether the agent has not finished with it, be it a task or a message.
const isOpen = item => ["toSend", "working"].includes(stateOf(item));

// A message of the user's in a task's conversation the agent has not finished: the task waits on the agent again — no ✓,
// the spinner, and it counts in the badge.
export const pendingOf = task => messagesOf(task).find(isOpen);

export function queueView() {
  const { toSend, working, done } = groups();
  const talk = working.concat(done).filter(task => hasConversation(task) && !isResolved(task));
  const asking = new Set(talk.filter(awaitedQuestion));
  talk.sort((a, b) => asking.has(b) - asking.has(a) || lastSaidAt(b) - lastSaidAt(a));
  const rest = tasks => tasks.filter(task => !talk.includes(task));
  return { talk, toSend, working: rest(working), done: rest(done) };
}

// The question the agent waits on: at work on the task or, with the task over, on a later message of its conversation.
export const awaitedQuestion = task => (hasSettled(task) ? null : openQuestion(task));

const hasConversation = task => messagesOf(task).length > 0 || entriesOf(task).some(({ kind }) => kind === "note" || kind === "question");

function lastSaidAt(task) {
  const entries = entriesOf(task).map(({ at }) => Date.parse(at) || 0);
  const messages = messagesOf(task).map(({ at }) => at || 0);
  return Math.max(receiptAt(receiptOf(task)) || 0, ...entries, ...messages);
}

// Ticked: its empty circle tapped, it leaves Follow-ups for its usual section — the overlay's own state,
// per device; it comes back when anything new is said in it (by the agent a note, a question, a reply or a reason, a
// done or failed receipt, not a step; by the user a message), whenever it gets here: not by the clock, as what the
// agent said while the device was away arrives later with an earlier time.
function heard(task) {
  const said = hasEnded(receiptOf(task)) ? ["end:" + task.id] : [];
  for (const { kind, id } of entriesOf(task)) if (kind !== "step") said.push("entry:" + id);
  for (const message of messagesOf(task)) {
    said.push("message:" + message.id);
    if (hasEnded(receiptOf(message))) said.push("end:" + message.id);
  }
  return said;
}

function isResolved(task) {
  const before = resolvedHeard[keyOf(task)];
  return Array.isArray(before) && heard(task).every(said => before.includes(said));
}

export function markResolved(task) {
  const listed = new Set(mine().map(keyOf));
  for (const key of Object.keys(resolvedHeard)) if (!listed.has(key)) delete resolvedHeard[key];
  resolvedHeard[keyOf(task)] = heard(task);
  try {
    localStorage.setItem(RESOLVED, JSON.stringify(resolvedHeard));
  } catch {
    // Private mode.
  }
}

// Whether the agent is done with it: neither at work, nor asking, nor with a message of the user's still to handle.
export const hasSettled = task => !isOpen(task) && !pendingOf(task);

// In Follow-ups, and settled: ticked before, it would look finished while the agent goes on. As the list has it now, for
// an open conversation keeps its task as it was when it opened.
export const resolvable = ({ id, ch }) => queueView().talk.some(task => task.id === id && task.ch === ch && hasSettled(task));

export function resolveFollowUp(task, row) {
  const finish = () => {
    markResolved(task);
    render();
  };
  if (!row || prefersStill()) {
    finish();
    return;
  }
  const fading = row.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-in", fill: "forwards" });
  fading.finished.then(finish, finish);
}

export function setUpFollowUps() {
  resolvedHeard = readKept(RESOLVED) || {};
}
