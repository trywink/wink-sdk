// Conversations: the agent's entries of each task (steps, notes, questions), kept in this browser.
import { remember, sentList } from "./list.js";
import { mediaRejected } from "./refused.js";
import { readKept, rewriteKept } from "./store.js";

export const THREADS = "wink-threads";
// The most entries that are kept of a task.
const MOST_ENTRIES = 200;
const MEDIA = [
  ["video", ["mp4", "mov", "webm"]],
  ["capture", ["png", "jpg", "jpeg", "heic", "webp"]],
  ["voice", ["m4a", "ogg", "wav", "mp3", "aac"]],
];

let threads;

// An older tab may already have stored a kind we do not understand. It is not a note or a follow-up.
const entryKinds = new Set(["step", "note", "question", "reply", "reason"]);
const knownEntry = entry => entryKinds.has(entry?.kind);

export const entriesOf = ({ ch, id }) => threads[ch]?.entries?.[id]?.filter(knownEntry) || [];

export const messagesOf = ({ ch, id }) => sentList().filter(item => item.ch === ch && item.thread === id && !item.retried);

// A question is open until a message answers it, or the user writes after it a message that answers no other.
export function answered(task, question) {
  const isAnswer = ({ id, answers }) => answers === question.id || (id > question.id && !answers);
  return messagesOf(task).some(message => !mediaRejected(message) && isAnswer(message));
}

// Another tab wrote them.
export function threadsCame(written) {
  threads = JSON.parse(written || "{}");
}

export function forgetThreads(ch) {
  const kept = rewriteKept(THREADS, kept => {
    delete kept[ch];
  });
  threads = kept || threads;
}

// Keeps what the computer said of its tasks. False when this browser could not.
export function takeEntries(ch, entries) {
  try {
    threads = JSON.parse(localStorage.getItem(THREADS) || "{}");
  } catch {
    return false;
  }
  threads[ch] ||= { entries: {} };
  threads[ch].entries ||= {};
  const kept = threads[ch].entries;
  for (const entry of entries) {
    if (!entry || typeof entry.id !== "string" || typeof entry.thread !== "string") continue;
    if (entry.kind === "task" || entry.kind === "message") {
      takeOutside(ch, entry);
      continue;
    }
    if (!knownEntry(entry)) continue;
    kept[entry.thread] ||= [];
    if (!kept[entry.thread].some(({ id }) => id === entry.id)) kept[entry.thread].push(entry);
  }
  keepKnown(ch, kept);
  try {
    localStorage.setItem(THREADS, JSON.stringify(threads));
  } catch {
    return false;
  }
  return true;
}

// Kept for the tasks this browser still knows, oldest first.
function keepKnown(ch, kept) {
  const items = sentList().filter(item => item.ch === ch);
  const known = new Set(items.map(({ id }) => id));
  const byID = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const id of Object.keys(kept)) {
    if (known.has(id)) kept[id] = kept[id].filter(knownEntry).sort(byID).slice(-MOST_ENTRIES);
    else delete kept[id];
  }
}

// A task or a reply sent from outside the app, for example from a terminal: listed as this browser's own, with who sent
// it (`from`); its files stay on the host.
function takeOutside(ch, { about: id, at, text, attachments, by, kind, thread }) {
  const isValid = typeof id === "string" && /^[0-9A-Za-z-]{1,64}$/.test(id);
  if (!isValid || sentList().some(item => item.id === id && item.ch === ch)) return;
  const time = Date.parse(at);
  const isMessage = kind === "message";
  remember({
    id,
    ch,
    text: text || "",
    at: Number.isNaN(time) ? Date.now() : time,
    fileCount: attachments?.length || 0,
    media: mediaOfNames((attachments || []).map(({ name }) => String(name || ""))),
    from: String(by || ""),
    outside: true,
    thread: isMessage ? thread : undefined,
    kind: isMessage ? "message" : undefined,
  });
}

// What files are, by their names.
export function mediaOfNames(names) {
  const extensions = names.map(name => (name.split(".").pop() || "").toLowerCase());
  const found = MEDIA.find(([, known]) => extensions.some(extension => known.includes(extension)));
  return found ? found[0] : "text";
}

export function setUpThreads() {
  threads = readKept(THREADS) || {};
}
