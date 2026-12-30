// The transports of the channels, and what is in their hands right now.
import { c } from "./config.js";
import { receive } from "./receive.js";
import { render } from "./render.js";
import { NOWHERE, outcomeOf } from "./transport.js";

const links = Object.create(null);

// The ids the transport has in hand right now (a send or an edit not answered yet): a withdrawal waits for it.
export const handing = new Set();

// Those whose turn to go is coming: sent with their «Send», or in the round going on (what carries files, and the rest).
export const asked = new Set();
export const line = { true: new Set(), false: new Set() };

export async function hand(id, call) {
  handing.add(id);
  render();
  try {
    return outcomeOf(await call());
  } catch {
    return { is: "unreachable" };
  } finally {
    handing.delete(id);
  }
}

// The channel's transport, connected the first time: what it says comes to receive().
export function via(ch) {
  if (!links[ch]) {
    const t = c.transport?.(ch) || NOWHERE;
    links[ch] = Promise.resolve(t.connect(said => receive(ch, said), { local: true })).then(
      () => t,
      () => t,
    );
  }
  return links[ch];
}

// One whose text is over the limit: only a transport that may have sent it before knows how to go on.
export function replayLongText(transport, manifest, files, isEdit) {
  if (!transport.replayLongText) return { refused: "tooLarge", code: "text_too_long" };
  return transport.replayLongText(manifest, files, isEdit);
}
