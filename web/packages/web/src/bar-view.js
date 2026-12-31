// How the mark and its bar look: what waits, what is on and what records.
import { c } from "./config.js";
import { showFold } from "./dock-layout.js";
import { dock, mark, opt, overpill, pill } from "./dom.js";
import { drawing, strokes } from "./draw.js";
import { pendingOf } from "./follow-ups.js";
import { icon, recordIcon } from "./icons.js";
import { mine } from "./list.js";
import { markNeedsPairing, open } from "./mark.js";
import { anchor, attached, hangFrom, panelOpen } from "./panels.js";
import { recording } from "./record.js";
import { count, face } from "./render.js";
import { asking } from "./talk.js";
import { factsOf } from "./signals.js";
import { groups, loaded } from "./tasks.js";
import { L, clock } from "./text.js";
import { elapsedSeconds } from "./time.js";

export function renderBar() {
  // Capture, drawing and recording are local tools, independent of signed host status.
  opt("capture").hidden = opt("draw").hidden = opt("record").hidden = false;
  const waiting = waitingCount();
  showFold();
  if (!panelOpen()) hangFrom(null);
  const isBeside = attached();
  dock.classList.toggle("away", panelOpen() && !isBeside); // a panel over everything: no mark, no capsule
  dock.classList.toggle("panel", isBeside); // a panel on the bar: its button selected, its labels gone
  for (const id of ["chat", "queue"]) {
    const selected = isBeside && anchor === id;
    opt(id).classList.toggle("on", selected);
    opt(id).setAttribute("aria-pressed", String(selected));
  }
  dock.classList.toggle("focus", open && (!!recording || drawing));
  renderMark(waiting);
  renderRecording();
  renderDraw();
  renderInbox(waiting);
}

// What waits on the agent: to send + in progress + the tasks over whose conversation has a message of the user's it has
// not finished; not those over and waiting on the user (their ✓). Before any receipt is known, what never reached the
// server.
function waitingCount() {
  if (!loaded) return mine().filter(({ diagnostic, unsent }) => !diagnostic && unsent).length;
  const { toSend, working, done } = groups();
  return toSend.length + working.length + done.filter(task => pendingOf(task)).length;
}

function setTitle(element, title) {
  element.title = title;
  element.setAttribute("aria-label", title);
}

function renderMark(waiting) {
  const needsPairing = markNeedsPairing();
  const isAsked = asking().length > 0;
  const badge = mark.querySelector(".badge");
  badge.hidden = !needsPairing && !waiting && !isAsked;
  badge.classList.toggle("needs-link", needsPairing);
  if (needsPairing) badge.textContent = "!";
  else badge.textContent = isAsked ? "?" : count(waiting);
  setTitle(mark, markTitle(needsPairing, isAsked));
  const value = needsPairing ? pairingValue() : !open && waiting ? L("Inbox (%lld)", waiting) : "";
  mark.setAttribute("aria-description", [value, L("Hold or right-click for connections")].filter(Boolean).join(". "));
  if (needsPairing) mark.setAttribute("aria-haspopup", "dialog");
  else mark.removeAttribute("aria-haspopup");
  // «Close» while open, unless recording or drawing: then only theirs.
  const tip = mark.querySelector(".tip");
  tip.textContent = L("Close");
  tip.classList.toggle("off", !open || !!recording || drawing);
}

function pairingValue() {
  const { pairing } = factsOf(c.channel());
  if (pairing === "revoked") return L("Revoked");
  return pairing === "pending" ? L("Pending") : L("Not paired");
}

function markTitle(needsPairing, isAsked) {
  if (open) return L("Close");
  if (needsPairing) return L("Wink · Connections");
  return isAsked ? L("%@ is asking you", c.agentName()) : L("Instructions");
}

// Read elapsed time as a duration when focused, without a live announcement on every tick.
const unit = name => new Intl.NumberFormat("en", { style: "unit", unit: name, unitDisplay: "long" });
const minutes = unit("minute");
const secondsUnit = unit("second");
function spokenElapsed(seconds) {
  const values = [];
  if (seconds >= 60) values.push(minutes.format(Math.floor(seconds / 60)));
  if (!seconds || seconds % 60) values.push(secondsUnit.format(seconds % 60));
  return L("Elapsed · %@", values.join(", "));
}

// Record: a ring with a pink dot; while recording, Ø48 accent with the 10×10 stop, and the elapsed time. Folded, that time
// is beside the mark, and stops it.
function renderRecording() {
  const seconds = recording ? elapsedSeconds(recording.started, recording.maxDuration) : 0;
  const elapsed = clock(seconds);
  const duration = recording && spokenElapsed(seconds);
  const isSaving = !!recording?.ending;
  pill.classList.toggle("off", open || !recording);
  const writing = !open && drawing && !recording;
  dock.classList.toggle("mini", writing || (!open && !!recording && !isSaving));
  if (dock.classList.contains("writing") !== writing) {
    dock.classList.toggle("writing", writing);
    if (writing) opt("erase").after(opt("chat"));
    else opt("queue").before(opt("chat"));
  }
  setTitle(opt("chat"), writing ? L("Write a message") : L("Chat"));
  dock.classList.toggle("saving", isSaving);
  overpill.hidden = !recording || !dock.classList.contains("away");
  const stopTitle = isSaving ? L("Saving recording…") : L("Stop recording");
  for (const element of [pill, overpill]) {
    if (recording) element.textContent = elapsed;
    setTitle(element, stopTitle);
  }
  const button = opt("record");
  for (const control of [pill, overpill, button]) {
    if (duration) control.setAttribute("aria-description", duration);
    else control.removeAttribute("aria-description");
  }
  face(button.querySelector(".face"), recording ? "stop" : "ring", recording ? icon("stop") : recordIcon(24));
  button.classList.toggle("rec", !!recording);
  setTitle(button, recording ? stopTitle : L("Record screen"));
  const tip = button.querySelector(".tip");
  tip.className = recording ? "tip rec" : "tip";
  tip.textContent = recording ? elapsed : L("Record screen");
}

// Draw: Ø48 in selectedBg with its icon in selectedFg while on, «Drawing».
function renderDraw() {
  const button = opt("draw");
  button.classList.toggle("on", drawing);
  button.setAttribute("aria-pressed", String(drawing));
  setTitle(button, drawing ? L("Stop drawing") : L("Draw"));
  button.querySelector(".tip").textContent = drawing ? L("Drawing") : L("Draw");
  opt("erase").disabled = !strokes.length; // muted until there are strokes
}

function renderInbox(waiting) {
  const button = opt("queue");
  const badge = button.querySelector(".badge");
  badge.hidden = !waiting;
  badge.textContent = count(waiting);
  button.setAttribute("aria-label", waiting ? L("Inbox (%lld)", waiting) : L("Inbox"));
}
