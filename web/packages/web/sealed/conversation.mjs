// How a device shows what it holds of a task (docs/SEALED-FORMAT.md).

const RANK = { received: 1, working: 2, done: 3, failed: 3 };

// A task's light while the host is connected, from what a device holds about it in the order it got it: receipts
// ({ receipt: state, about }) and step entries ({ step: text, about }). A step entry is a `working` receipt there; a
// later one never lowers what an earlier said, and a final one replaces anything.
export function taskLight(held, task) {
  let state = null;
  for (const item of held) {
    if (item.about !== task) continue;
    const said = "step" in item ? "working" : item.receipt;
    if (state === null || RANK[said] >= RANK[state]) state = said;
  }
  if (state === null) return "pending";
  if (RANK[state] === 3) return "finished";
  return state === "working" ? "green" : "yellow";
}

// The order a device draws a conversation in: its entries in the order of their ids, and
// the answer of each receipt (`reply` of `done`, `reason` of `failed`) that no `reply` or `reason` entry gives, at the
// receipt's `at`, after the entries of that second. A run of `step` entries with the same text and the same `at`, each
// about a different instruction, is drawn once (a step said of several ids); a step said again is drawn again. Returns
// what is drawn, in order: an entry's id, or `answer:<id>` for a receipt's answer about that id.
export function drawnConversation(entries, receipts) {
  const drawn = [];
  let run = null;
  for (const item of inOrder(entries, receipts)) {
    const isSameStep = item.kind === "step" && run?.text === item.text && run.at === item.at && !run.abouts.has(item.about);
    if (isSameStep) {
      run.abouts.add(item.about);
      continue;
    }
    run = item.kind === "step" ? { text: item.text, at: item.at, abouts: new Set([item.about]) } : null;
    drawn.push(item.answer === undefined ? item.id : `answer:${item.answer}`);
  }
  return drawn;
}

function inOrder(entries, receipts) {
  const sorted = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const answered = new Set(sorted.filter(({ kind }) => kind === "reply" || kind === "reason").map(({ about }) => about));
  const answers = receipts
    .filter(receipt => answerOf(receipt) !== undefined && !answered.has(receipt.id))
    .map(({ id, at }) => ({ answer: id, at: Date.parse(at) }))
    .sort((a, b) => a.at - b.at);
  const items = [];
  for (const entry of sorted) {
    while (answers.length && answers[0].at < Date.parse(entry.at)) items.push(answers.shift());
    items.push(entry);
  }
  return [...items, ...answers];
}

function answerOf({ state, reply, reason }) {
  if (state === "done") return reply;
  return state === "failed" ? reason : undefined;
}
