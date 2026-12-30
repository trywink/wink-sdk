// What the computer and Wink Cloud say, through the channel's transport: kept, and shown.
import { c } from "./config.js";
import { showStatus } from "./connection-status.js";
import { sheetSession } from "./connections.js";
import { saveDelivery } from "./delivery.js";
import { flushUnsent } from "./flush.js";
import { keepLight, keepPanel } from "./kept-signals.js";
import { bootstrap, policies } from "./limits.js";
import { sentList } from "./list.js";
import { cancelScreenRequest, recording } from "./record.js";
import { reconcileDelivery } from "./refused.js";
import { render } from "./render.js";
import { stopSharing } from "./share.js";
import { SETTLE, factsOf, readyForReplies } from "./signals.js";
import { RECEIPTS } from "./store.js";
import { rounds } from "./sync.js";
import { receipts, receiptsCame, take } from "./tasks.js";
import { takeEntries } from "./threads.js";

// How long before a new connection what the computer said may be of it already, in milliseconds.
const HANDED_BEFORE = 5000;

// Shown at the end of the round, during one. False when this browser could not store it, so the transport says it again.
export function receive(ch, said) {
  if (!said) return true;
  const isGone = said.pairing === "revoked" || said.pairing === "unpaired";
  takePolicy(ch, said.policy, isGone);
  const areEntriesKept = !Array.isArray(said.entries) || takeEntries(ch, said.entries);
  const receiptsTaken = Array.isArray(said.receipts) ? takeReceipts(ch, said.receipts) : "kept";
  if (receiptsTaken === "unread") return false;
  if ("presence" in said) c.setPresence(ch, said.presence || null);
  if (said.clock) window.dispatchEvent(new CustomEvent("wink-clock", { detail: said.clock }));

  const facts = factsOf(ch);
  const wasAway = !readyForReplies(ch);
  const isAnotherDevice = said.pairing && facts.deviceID && facts.deviceID !== said.deviceID;
  if ("resting" in said) facts.resting = said.resting;
  if (isGone) {
    facts.resting = false;
    delete facts.blockedUntil;
  }
  if ("blockedUntil" in said) facts.blockedUntil = said.blockedUntil;
  if (isGone || isAnotherDevice) forgetComputer(ch, facts, said);
  if (typeof said.link?.reached === "boolean") takeLink(facts, said.link);
  if (said.host) takeHost(facts, said.host);
  // A light from before a cut or a rest is for display only.
  if (said.resting || said.link?.reached === false) facts.needsHost = true;
  if (said.pairing) takePairing(facts, said);
  keepLight(ch);
  if (said.usage) keepPanel(ch, { usage: said.usage });
  if (said.link?.reached || (said.host && facts.link?.reached && !facts.resting)) {
    keepPanel(ch, { checked: Date.now(), signed: facts.attendance?.heard });
  }
  if (ch === c.channel() && wasAway && readyForReplies(ch)) {
    const waiting = sentList().some(item => item.ch === ch && item.queuedDuringCut && item.unsent);
    if (waiting) flushUnsent();
  }
  if (sheetSession?.ch === ch) showStatus(sheetSession);
  // No longer paired: nothing goes on recording or being shared for it. What was recorded is kept in its card.
  if (isGone && ch === c.channel()) {
    cancelScreenRequest();
    recording?.stop();
    stopSharing();
  }
  if (!rounds) render();
  if (!areEntriesKept || receiptsTaken !== "kept") return false;
  if (c.sealed(ch) && (said.entries?.length || said.receipts?.length)) return saveDelivery(ch);
  return true;
}

function takePolicy(ch, policy, isGone) {
  const isWhole = policy && Object.keys(bootstrap).every(key => Number.isSafeInteger(policy[key]) && policy[key] > 0);
  if (isWhole) policies.set(ch, policy);
  if (isGone) policies.delete(ch);
}

// "kept", "unread" when what there was cannot be read, or "unwritten".
function takeReceipts(ch, said) {
  try {
    const latest = JSON.parse(localStorage.getItem(RECEIPTS) || "{}");
    for (const [key, receipt] of Object.entries(latest)) take(key.slice(0, key.lastIndexOf("/")), receipt);
  } catch {
    return "unread";
  }
  for (const receipt of said) take(ch, receipt);
  reconcileDelivery();
  receiptsCame();
  const known = new Set(sentList().map(item => item.ch + "/" + item.id));
  const kept = Object.entries(receipts).filter(([key]) => known.has(key));
  try {
    localStorage.setItem(RECEIPTS, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    return "unwritten";
  }
  return "kept";
}

// A previous installation's signed presence must never verify its successor.
function forgetComputer(ch, facts, said) {
  delete facts.attendance;
  delete facts.speaksFrom;
  delete facts.connected;
  delete facts.since;
  if (!("presence" in said)) c.setPresence(ch, null);
}

function takeLink(facts, link) {
  if (link.reached && !facts.link?.reached) {
    facts.reachedAt = Date.now();
    facts.heard = false;
    setTimeout(render, SETTLE);
  }
  facts.link = link;
}

function takeHost(facts, { connected, since, attendance }) {
  if (typeof connected === "boolean") {
    // What the computer said before is of its earlier connection. A signal Wink Cloud kept is handed a moment before
    // this, so with the first one's end not seen, what has just come is of the new one.
    const isNewConnection = facts.connected && facts.since != null && since !== facts.since;
    if (!connected) facts.speaksFrom = Date.now();
    else if (isNewConnection) facts.speaksFrom = Date.now() - HANDED_BEFORE;
    facts.needsHost = false;
    facts.connected = connected;
    facts.since = since;
  }
  if (attendance) {
    facts.attendance = { heard: Date.now(), ...attendance };
    facts.heard = true;
  }
}

function takePairing(facts, { pairing, restoringLink, deviceID, pairingError }) {
  const isDevice = typeof deviceID === "string" && /^[0-9a-f]{32}$/.test(deviceID);
  facts.pairing = pairing;
  facts.restoringLink = pairing === "pending" && restoringLink === true;
  facts.deviceID = pairing === "paired" && isDevice ? deviceID : null;
  facts.pairingError = pairingError;
}
