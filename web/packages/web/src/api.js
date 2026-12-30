// What a page has as window.Wink.
import { start } from "./start.js";
import { fromTag } from "./tag.js";

// What is on the screen now, said by the page each time it changes (it replaces the last): sent with every
// instruction for the agent, over the config's front.metadata. The same call as iOS's Wink.screen(metadata:).
export let onScreen = {};
// Whether something of Wink is open or being recorded, for a page that reloads by itself.
let busy = false;

export function setBusy(isBusy) {
  busy = isBusy;
}

// The values as words, without the ones that are missing.
export function strings(values) {
  const present = Object.entries(values || {}).filter(([, value]) => value != null);
  return Object.fromEntries(present.map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)]));
}

// The user's verbs, as the overlay sends them, for a page to send from its own code once started:
// Wink.task(text, { files }) and Wink.reply(taskId, text, { files }); each resolves to the new id (null if refused).
const notStarted = async () => {
  throw new Error("Wink: call Wink.start() first");
};

export const Wink = {
  channel: null,
  fonts: null,
  start,
  screen: metadata => {
    onScreen = strings(metadata);
  },
  busy: () => busy,
  task: notStarted,
  reply: notStarted,
  fromTag,
};
