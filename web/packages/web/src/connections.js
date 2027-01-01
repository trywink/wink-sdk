// Connections: the sheet with the state of each part between this page and the agent.
import { CLIENT } from "../transport/relay.mjs";
import { resetAliases, takeAliases } from "./aliases.js";
import { c } from "./config.js";
import { setUpRows, showChecked, showStatus } from "./connection-status.js";
import { usable } from "./dock-layout.js";
import { $, opt, stage } from "./dom.js";
import { via } from "./handing.js";
import { icon, svg } from "./icons.js";
import { keepPanel, panelOf } from "./kept-signals.js";
import { open } from "./mark.js";
import { dragged } from "./mark-drag.js";
import { cancelHold, endPress, markPress } from "./mark-hold.js";
import { drawIn } from "./page-policy.js";
import { closePairing, setUpPairing } from "./pairing.js";
import { panelOpen } from "./panels.js";
import { recording, requestingScreen } from "./record.js";
import { update } from "./render.js";
import { setUpRoundTrip } from "./round-trip.js";
import { factsOf } from "./signals.js";
import { L } from "./text.js";
import { takeUsage } from "./usage.js";
import { hiddenNow } from "./visibility.js";
import { voice, voiceRequest } from "./voice.js";
import { picking } from "./zone.js";

export let connections; // the sheet
export const field = selector => connections.querySelector(selector);
// The channel that opened the sheet, and what is asked for it: an answer that comes for another one is dropped.
export let sheetSession;
export const valid = session => !!session && connections.open && session === sheetSession && session.ch === c.channel();
// Whether a press on a dialog fell on what is behind it.
export function isOutside({ clientX, clientY }, dialog) {
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}

// The check of Wink Cloud.

// A check belongs to this sheet and to this time in front. It holds nothing else up: while a slow one lasts, a code can
// be entered and the test run.
export async function checkCloud(session) {
  if (!valid(session) || !c.sealed(session.ch) || document.hidden || session.checking || session.committing) return;
  const check = (session.checking = {});
  const isCurrent = () => valid(session) && session.checking === check;
  showStatus(session);
  let isReachable = false;
  try {
    const transport = await via(session.ch);
    if (!isCurrent()) return;
    const device = session.deviceID;
    if (device && transport.snapshot) {
      const result = await transport.snapshot();
      if (!isCurrent() || session.deviceID !== device) return;
      takeUsage(session.ch, result.usage);
      takeAliases(session, result.aliases);
      isReachable = result.reachable;
    } else {
      isReachable = await transport.testConnection();
      if (device && isCurrent() && session.deviceID === device) {
        const [usage, aliases] = await Promise.all([transport.usage?.(), transport.aliases?.()]);
        if (isCurrent() && session.deviceID === device) {
          takeUsage(session.ch, usage);
          takeAliases(session, aliases);
        }
      }
    }
  } catch {
    // It is not reachable.
  }
  if (!isCurrent()) return;
  session.checking = null;
  session.probe = !!isReachable;
  session.asked = false;
  if (isReachable) {
    const now = Date.now();
    showChecked(now);
    keepPanel(session.ch, { checked: now, signed: factsOf(session.ch).attendance?.heard ?? panelOf(session.ch)?.signed });
  }
  showStatus(session);
}

export function restartCloud(session) {
  if (!valid(session)) return;
  session.checking = null;
  session.probe = undefined;
  checkCloud(session);
}

// Opening and closing.

function resetConnections() {
  resetAliases(sheetSession);
  if (sheetSession) sheetSession.committing = false;
  field(".usageBlock").hidden = true;
  closePairing(true);
  clearInterval(sheetSession?.timer);
  field(".device").hidden = true;
  for (const selector of [".device code", ".confirmed", "time", ".checks output"]) field(selector).textContent = "";
  sheetSession = null;
  update();
}

export function fitConnections() {
  const viewport = window.visualViewport;
  if (!connections.open || !viewport) return;
  for (const dialog of [connections, field(".enrol")]) {
    dialog.style.top = viewport.offsetTop + "px";
    dialog.style.bottom = Math.max(0, usable().height - viewport.offsetTop - viewport.height) + "px";
    dialog.style.maxHeight = Math.max(0, viewport.height - 32) + "px";
  }
}

// Whether the overlay is in the middle of something that the sheet would cut.
function isBusy(fromPanel) {
  const isOtherOpen = fromPanel ? !panelOpen() : open || panelOpen();
  return isOtherOpen || recording || requestingScreen || picking() || voice || voiceRequest || hiddenNow || dragged;
}

export function openConnections(event, fromPanel = false) {
  const isTouchHold = markPress?.touch && (!event || event.type === "contextmenu");
  cancelHold();
  if (isBusy(fromPanel)) return;
  event?.preventDefault();
  event?.stopPropagation();
  if (connections.open) return;
  endPress(!fromPanel);
  resetConnections();
  const session = (sheetSession = { ch: c.channel() });
  connections.showModal();
  fitConnections();
  if (isTouchHold) answerHold();
  update();
  showStatus(session);
  session.timer = setInterval(() => showStatus(session), 1000);
}

// What a finger that holds the mark feels and sees.
function answerHold() {
  try {
    navigator.vibrate?.(12);
  } catch {
    // Not every touch device has it.
  }
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  connections.animate?.([{ transform: "scale(.97)" }, { transform: "scale(1)" }], { duration: 130, easing: "ease-out" });
}

// The sheet.

const pencil = svg(
  18,
  '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="m4 20 1.1-4.4L16.6 4.1a1.6 1.6 0 0 1 2.3 0l1 1a1.6 1.6 0 0 1 0 2.3L8.4 18.9Z"/><path d="m14.4 6.3 3.3 3.3"/></g>',
);
const sheetMarkup =
  () => `<header><div class="sheetTitle"><strong></strong><small class="sdkVersion"></small></div><button class="x dismiss">${icon("close", 20)}</button></header>
    <div class="usageBlock" hidden><div class="usageHeading"><h3 class="usageTitle"></h3></div>
    <section class="group usage"></section><small class="usageNote"></small></div>
    <h3><span></span><time></time></h3><section class="network"><button class="pairAction" aria-haspopup="dialog"></button></section>
    <div role="status"><small class="blocked" hidden></small><small class="staleBalance" hidden></small></div>
    <h3 class="accountTitle"></h3><section class="group linkGroup">
    <div class="linkRows"></div><small class="pendingHelp" hidden></small>
    <div class="names" hidden>
      <div class="namePair accountAlias"><span></span><bdi></bdi></div>
      <button class="namePair deviceAlias" type="button"><span></span><b><bdi></bdi>${pencil}</b></button>
      <div class="nameEditor" hidden><small id="aliasHint"></small><div><button type="button" class="cancelAlias"></button><button
      type="button" class="saveAlias"></button></div></div>
      <small class="nameError" role="alert" hidden></small>
    </div>
    <div class="device" hidden><span></span><code></code></div></section>
    <h3 class="testTitle"></h3><section class="group checks"><div class="signals"></div><button class="probe"></button>
    <div class="echo"><button><span></span><small class="confirmed"
      aria-live="polite"></small></button><small></small></div><output aria-live="polite"></output></section>
    <dialog class="enrol" aria-labelledby="pairTitle"><header><strong id="pairTitle"></strong><button
      class="x pairClose">${icon("close", 20)}</button></header>
    <div class="digits"><input autofocus aria-describedby="pairHint" type="text" inputmode="numeric"
      autocomplete="one-time-code" spellcheck="false">
    ${'<span aria-hidden="true"></span>'.repeat(6)}</div>
    <small id="pairHint"></small><small id="pairReplaces" class="replaces" hidden></small><output class="pairResult"
      aria-live="polite"></output></dialog>`;
function nameParts() {
  connections.setAttribute("aria-label", L("Wink · Connections"));
  field(".dismiss").setAttribute("aria-label", L("Close"));
  field("time").title = L("Last connection");
  field("strong").textContent = L("Wink · Connections");
  field(".sdkVersion").textContent = `SDK ${CLIENT.split("/").pop()}`;
  field("h3 span").textContent = L("Connection");
  field(".accountTitle").textContent = L("Account");
  field(".testTitle").textContent = L("Test");
  field(".device span").textContent = L("Device ID");
  field(".probe").textContent = L("Check Wink Cloud");
}

export function setUpConnections() {
  connections = document.createElement("dialog");
  connections.className = "connections";
  drawIn(connections, sheetMarkup());
  stage.append(connections);
  nameParts();
  setUpPairing();
  setUpRoundTrip();
  setUpRows();

  field(".dismiss").onclick = () => connections.close();
  // Asked for with the button, it waits for its answer. The others change nothing on the screen until they have one.
  field(".probe").onclick = () => {
    const session = sheetSession;
    if (!valid(session)) return;
    session.asked = true;
    checkCloud(session);
    showStatus(session);
  };
  connections.addEventListener("click", event => {
    if (event.target === connections && isOutside(event, connections)) connections.close();
  });
  connections.onclose = () => {
    if (!connections.open) resetConnections();
  };
  $(".presence").addEventListener("click", event => openConnections(event, true));
  for (const id of ["send-help", "talk-send-help"]) opt(id).onclick = event => openConnections(event, true);
}
