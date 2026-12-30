// Pairing: the six digits, the number that both devices show, and the channel that they are of.
import { composing, draftTimer, dropCard, editing, inThread, restoreDraft, saveDraft } from "./card.js";
import { c } from "./config.js";
import { showStatus } from "./connection-status.js";
import { connections, field, fitConnections, isOutside, restartCloud, sheetSession, valid } from "./connections.js";
import { forgetChannel, hasUnsent } from "./forget-channel.js";
import { via } from "./handing.js";
import { drawIn } from "./page-policy.js";
import { cardVoice } from "./panels.js";
import { render } from "./render.js";
import { runInSheet } from "./round-trip.js";
import { SENT, readLocal } from "./store.js";
import { refresh } from "./sync.js";
import { leaveTalk } from "./talk.js";
import { L } from "./text.js";
import { cancelVoiceRequest, stopVoice } from "./voice.js";

const CODE_LENGTH = 6;
// What is typed goes by itself, but not at once: the number the computer shows has eight digits, and its first six
// are no code.
const CODE_PAUSE = 1000;
const LINK_TIME = 180_000;
// The pairing's own sheet, the button that opens it and the field of the code.
let popover;
let pairAction;
let invitation;
let codeTimer;
// Until when a digit is what was left of a number typed whole, and how many digits there were before the last change.
let spillsUntil = 0;
let filledDigits = 0;
// The sheet.

function showCodeEntry(isEntering) {
  field(".digits").hidden = field("#pairHint").hidden = !isEntering;
  field("#pairTitle").textContent = isEntering ? L("Six-digit pairing code") : L("Check the number");
}

function openPairing() {
  if (pairAction.disabled || !connections.open) return;
  sayWhatIsReplaced(sheetSession.ch);
  popover.showModal();
  fitConnections();
  invitation.focus({ preventScroll: true });
  paintDigits();
}

// Said before the code goes: entering it is what replaces the channel.
function sayWhatIsReplaced(ch) {
  const channelID = c.channelID(ch);
  const note = field(".replaces");
  note.hidden = true;
  invitation.setAttribute("aria-describedby", "pairHint");
  if (!channelID || !c.linkedElsewhere || !hasUnsent(ch)) return;
  c.linkedElsewhere(channelID).then(isLinkedElsewhere => {
    if (isLinkedElsewhere) return;
    note.hidden = false;
    invitation.setAttribute("aria-describedby", "pairHint pairReplaces");
    fitConnections();
  });
}

// `isForced`: closes it even with a number in sight.
export function closePairing(isForced = false) {
  if (sheetSession?.committing) return;
  clearTimeout(codeTimer);
  const link = sheetSession?.link;
  // With a number in sight, the computer still asks about it: that is said before the sheet goes.
  if (!isForced && link && !link.signal.aborted && field(".match")) {
    link.abort("cancelled");
    return;
  }
  link?.abort("closed");
  showCodeEntry(true);
  invitation.value = field(".pairResult").textContent = "";
  paintDigits();
  popover.close();
}

// Shows whether this browser can be paired now.
export function showPairing(session, { pairing }) {
  const canPair = c.sealed(session.ch) && ["unpaired", "revoked"].includes(pairing);
  const isLinkBroken = navigator.onLine !== false && session.probe !== false && pairing === "unpaired";
  pairAction.classList.toggle("broken-link", isLinkBroken);
  field(".pairClose").disabled = !!session.committing;
  pairAction.disabled = !canPair || !!session.running;
  if (!canPair && popover.open) closePairing();
  invitation.disabled = !!session.running;
  paintDigits();
}

export function setUpPairing() {
  popover = field(".enrol");
  pairAction = field(".pairAction");
  invitation = field("input");
  invitation.setAttribute("aria-label", L("Six-digit pairing code"));
  field("#pairHint").textContent = L("On your computer, open Wink, choose the channel and click “Add device”.");
  field(".replaces").textContent = L(
    "Pairing another channel deletes the previous one’s tasks from this app, including what you have not sent.",
  );
  field(".pairClose").setAttribute("aria-label", L("Close"));
  showCodeEntry(true);

  pairAction.onclick = openPairing;
  field(".pairClose").onclick = () => closePairing();
  popover.oncancel = event => {
    event.preventDefault();
    closePairing();
  };
  popover.onclick = event => {
    if (event.target === popover && isOutside(event, popover)) closePairing();
  };
  invitation.onclick = invitation.onselect = paintDigits;
  invitation.oninput = invitation.onchange = invitation.oncompositionend = takeTyped;
}

// The code.

function paintDigits() {
  const next = Math.min(CODE_LENGTH - 1, invitation.selectionStart ?? invitation.value.length);
  field(".digits")
    .querySelectorAll("span")
    .forEach((box, index) => {
      box.textContent = invitation.value[index] || "";
      box.classList.toggle("next", index === next);
    });
}

function takeTyped(event) {
  if (event.isComposing || !popover.open || !valid(sheetSession) || sheetSession.running) return;
  const code = pairingDigits(invitation.value);
  // Some password managers emit only change. Ignore blur after a cleared attempt.
  if (event.type === "change" && code?.length !== CODE_LENGTH) return;
  // Whoever types the number whole: what follows the seventh digit is no new code, and the reason stays.
  if (code?.length === 1 && performance.now() < spillsUntil) {
    invitation.value = "";
    paintDigits();
    return;
  }
  const isSpill = code == null && filledDigits === CODE_LENGTH;
  spillsUntil = isSpill ? performance.now() + CODE_PAUSE : 0;
  filledDigits = code?.length ?? 0;
  field(".pairResult").textContent = code == null ? L("Enter exactly six digits.") : "";
  if (code !== invitation.value) invitation.value = code ?? "";
  paintDigits();

  clearTimeout(codeTimer);
  if (code?.length !== CODE_LENGTH || pairAction.disabled) return;
  codeTimer = setTimeout(() => {
    if (popover.open && invitation.value === code && !pairAction.disabled) pair();
  }, CODE_PAUSE);
}

// The digits of what was typed, in any script. Null when it is no code.
function pairingDigits(value) {
  if (value.length > 64 || new TextEncoder().encode(value).length > 64) return null;
  let digits = "";
  let isApart = false;
  for (const char of value.trim()) {
    if (/[\p{White_Space}•-]/u.test(char)) {
      isApart = true;
      continue;
    }
    // In two halves at most: in pairs, it is the number to compare.
    if (isApart && digits.length !== 3) return null;
    isApart = false;
    if (digits.length === 6 || !/\p{Nd}/u.test(char)) return null;
    // Decimal Unicode sets are contiguous 0–9, sometimes several adjacent sets.
    const point = char.codePointAt(0);
    let start = point;
    while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
    digits += (point - start) % 10;
  }
  return digits;
}

// The link.

async function pair() {
  const session = sheetSession;
  if (!valid(session) || session.running) return;
  showStatus(session);
  const output = field(".pairResult");
  const link = (session.link = new AbortController());
  const code = invitation.value;
  invitation.value = "";
  await runInSheet(session, "pair", output, {
    isCurrent: () => valid(session),
    async work(transport, progress) {
      if (popover.open && !link.signal.aborted) await pairWith(session, transport, { code, link, output, progress });
      else output.textContent = "";
    },
    fail(error) {
      if (!popover.open) return;
      showCodeEntry(true);
      output.textContent = whyNotPaired(error, link.signal);
    },
  });
  if (valid(session) && popover.open) invitation.focus({ preventScroll: true });
}

// The code for a link, the number confirmed on both, and the channel it is of.
async function pairWith(session, transport, { code, link, output, progress }) {
  // Before the code is spent: nothing to try again here.
  if (!window.isSecureContext) throw { code: "no_https" };
  if (readLocal(SENT) === undefined) throw { code: "no_storage" };
  const askSameNumber = number => new Promise(agree => showNumber(session, number, { link, output, progress, agree }));
  const timer = setTimeout(() => link.abort("expired"), LINK_TIME);
  let reference;
  try {
    reference = await transport.exchangeCode(code, askSameNumber, link.signal);
  } finally {
    clearTimeout(timer);
  }
  if (!valid(session)) return;
  link.signal.throwIfAborted();
  session.committing = true;
  showStatus(session);
  field(".answers")?.remove();
  (field(".approval span:not(.spin)") || output).textContent = L("Sending…");
  try {
    await commit(session, transport, reference);
  } finally {
    session.committing = false;
  }
  if (!valid(session)) return;
  closePairing(true);
  restartCloud(session);
}

// The number that both show: the person says it is the same, or cancels.
function showNumber(session, number, { link, output, progress, agree }) {
  if (!valid(session) || link.signal.aborted || !popover.open) return;
  showCodeEntry(false);
  drawIn(
    output,
    `<div class="match" tabindex="-1"><strong></strong><b></b><small></small><span class="answers">
    <button type="button" class="refuse"></button><button type="button" class="agree"></button></span></div>`,
  );
  field(".match strong").textContent = L("Do you see this number on your computer?");
  field(".match b").textContent = number;
  field(".match small").textContent = L("Confirm on both. If it is different, cancel.");
  field(".refuse").textContent = L("Cancel");
  field(".agree").textContent = L("They match");
  field(".refuse").onclick = () => closePairing();
  field(".agree").onclick = () => {
    showWaiting(progress);
    agree();
  };
  fitConnections();
  // Not on a button: Return answers nothing here.
  field(".match").focus({ preventScroll: true });
}

// The number stays: the computer may still be asking about it.
function showWaiting(progress) {
  const waiting = document.createElement("span");
  waiting.className = "approval";
  const words = document.createElement("span");
  words.textContent = L("Waiting for the other device…");
  waiting.append(progress, words);
  field(".match small").replaceWith(waiting);
  // It keeps its place: a second press on it must not land on Cancel.
  field(".agree").disabled = true;
  field(".match").focus({ preventScroll: true });
}

async function commit(session, transport, reference) {
  if (!reference) throw Error();
  if (!c.bind) {
    if (!(await transport.pair(reference))) throw Error();
    return;
  }
  const { next, replaced } = (await c.bind(reference, via, session.ch)) || {};
  if (!next) throw Error();
  if (session.ch !== next) await moveTo(session, next, replaced);
  render();
  refresh();
}

// The code was of another channel: the sheet and the panels go over to it.
async function moveTo(session, next, replaced) {
  const previous = session.ch;
  // The old card goes with its channel, unless another project of this address still goes there. Invalidate
  // callbacks that still own it.
  if (replaced) clearTimeout(draftTimer);
  else if (composing && !editing && !inThread) saveDraft(true);
  cancelVoiceRequest();
  if (cardVoice()) stopVoice(false);
  dropCard(next);
  leaveTalk();
  session.ch = next;
  if (replaced) await forgetChannel(previous, replaced);
  restoreDraft();
}

// Why it did not link, in words for the person: first what this device or the other one said, then the answer of Wink
// Cloud.
function whyNotPaired(error, { aborted: isAborted, reason }) {
  if (isAborted && reason === "cancelled") return L("Cancel on the other device too.");
  switch (error?.code) {
    case "outdated":
      return L("Update Wink on this device to pair it.");
    case "claimed":
      return L("Another device has already used this code. Cancel on your computer and ask for a new one.");
    case "other_address":
      return L("This app and your computer use different Wink Cloud addresses.");
    case "cancelled":
      return L("Cancelled on the other device. Ask for a new code.");
    case "bad_commitment":
      return L("Your computer could not be verified. Ask for a new code.");
  }
  const linkStatus = isAborted && reason === "expired" ? 410 : error?.linkStatus;
  switch (linkStatus) {
    case 400:
    case 404:
      return L("Check the six-digit code on your Mac.");
    case 403:
      return L("Pairing was not approved.");
    case 410:
      return L("Wrong or expired code. Check it, or request a new one on your Mac.");
  }
  switch (error?.code) {
    case "too_many_devices":
      return L("This channel cannot take more devices. Unpair one on your Mac.");
    case "expired":
    case "used":
      return L("Wrong or expired code. Check it, or request a new one on your Mac.");
    case "link_conflict":
      return L("This link belongs to another channel. Request a new code on your Mac.");
    case "no_https":
      return L("Wink needs HTTPS to pair. Open this page with an https:// address.");
    case "no_storage":
      return L("This browser blocks the storage Wink needs to pair. Allow cookies and site data for this page.");
  }
  const status = linkStatus || error?.status;
  if (status === 429 || status >= 500) return L("Wink Cloud is not available right now. Try again later.");
  if (status || error?.code === "malformed") return L("Wink Cloud refused the pairing. Request a new code on your Mac.");
  return L("Could not pair. Check your connection and try again.");
}
