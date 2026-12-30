// Discarding what never reached the other side, once the person agrees.
import { c } from "./config.js";
import { opt, question, root } from "./dom.js";
import { panelBox } from "./focus.js";
import { handing, via } from "./handing.js";
import { keep, receiptOf, sentList } from "./list.js";
import { mediaRejected } from "./refused.js";
import { update } from "./render.js";
import { activeRetries, retryKey } from "./retry.js";
import { titleOf } from "./row-words.js";
import { store } from "./store.js";
import { leaveTalk, replying } from "./talk.js";
import { L } from "./text.js";
import { due } from "./waiting.js";

// Answers the question being asked.
export let settle = null;

// What can go.

// A missing response after handoff is not a rejection. Even a failed
// receipt proves delivery, and edits belong to the delivered item.
export function canDiscardLocal(item) {
  if (!item || item.outside || receiptOf(item) || handing.has(item.id) || activeRetries.has(retryKey(item))) return false;
  if (item.closed || item.withdrawn || item.changed || item.retried || item.editFailed || item.expires) return false;
  if (mediaRejected(item) || item.resend === "badFile" || item.resend === "idTooOld") return true;
  if (item.resend) return false;
  const neverWent = item.unsent && (!item.handed || (item.cap && !due(item)));
  const wasRefused = item.error && (item.localRefusal || item.handed === false);
  return !!(neverWent || wasRefused);
}

// It and what hangs from it, or nothing when any of them cannot go.
export function discardable(item, rows = sentList()) {
  if (!item || item.ch !== c.channel() || !canDiscardLocal(item)) return [];
  const channel = rows.filter(row => row.ch === item.ch);
  const items = [item];
  for (const { id } of items) {
    for (const child of channel.filter(row => row.thread === id || row.refersTo === id)) {
      if (items.includes(child) || !canDiscardLocal(child)) return [];
      items.push(child);
    }
  }
  return items;
}

// Asking.

// «Discard» or «Cancel», and what would go: a tap outside and Escape are «Cancel».
function ask(title, lines) {
  settle?.(false);
  const focused = root.activeElement;
  question.querySelector("h2").textContent = title;
  question.querySelector(".what").replaceChildren(
    ...lines.map(line => {
      const element = document.createElement("div");
      element.textContent = line;
      return element;
    }),
  );
  opt("ask-yes").textContent = L("Discard");
  opt("ask-no").textContent = L("Cancel");
  question.hidden = false;
  opt("ask-no").focus({ preventScroll: true });
  return new Promise(resolve => {
    settle = isAgreed => {
      settle = null;
      question.hidden = true;
      if (focused?.isConnected) focused.focus({ preventScroll: true });
      else panelBox()?.focus({ preventScroll: true });
      resolve(isAgreed);
    };
  });
}

export async function discardMedia(item) {
  const find = rows =>
    discardable(
      rows.find(row => row.ch === item.ch && row.id === item.id),
      rows,
    );
  // Asked with no lock held: what waits goes on being sent meanwhile.
  const agreed = find(sentList());
  if (!agreed.length) return;
  const title = L("Discard") + (agreed.length > 1 ? " (" + agreed.length + ")" : "");
  const isAgreed = await ask(
    title,
    agreed.map(row => titleOf(row).slice(0, 100)),
  );
  if (!isAgreed) return;
  const agreedIDs = new Set(agreed.map(({ id }) => id));
  let hasChanged = false;
  const remove = async () => {
    const rows = sentList();
    const items = find(rows);
    hasChanged = items.length !== agreed.length || items.some(({ id }) => !agreedIDs.has(id));
    if (!hasChanged) await removeRows(items, rows);
  };
  // Same lock order as retry(): never wait for an in-flight retry and
  // accidentally discard its source after the new delivery has begun.
  if (!navigator.locks) await remove();
  else await navigator.locks.request(retryKey(item), { ifAvailable: true }, lock => lock && navigator.locks.request("wink:queue", remove));
  if (hasChanged) await discardMedia(item); // no longer what was agreed to: asked again, if there is still something
}

async function removeRows(items, rows) {
  const isOne = ({ id, ch }) => items.some(item => item.id === id && item.ch === ch);
  keep(rows.filter(row => !items.includes(row)));
  if (sentList().some(isOne)) return;
  for (const { id, ch } of items) {
    await store.del(id);
    // release only removes the local encrypted journal, never a remote instruction.
    try {
      const transport = await via(ch);
      await transport.release?.(id);
    } catch {
      // Local cleanup only.
    }
  }
  if (replying && isOne(replying)) leaveTalk();
  update();
}

export function setUpDiscard() {
  opt("ask-yes").addEventListener("click", () => settle?.(true));
  opt("ask-no").addEventListener("click", () => settle?.(false));
  question.addEventListener("click", ({ target }) => {
    if (target === question) settle?.(false);
  });
}
