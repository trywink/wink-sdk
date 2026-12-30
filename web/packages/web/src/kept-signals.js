// What Connections and the Inbox last heard of the light, the plan and the names, for this device, kept for the next page.
import { c } from "./config.js";
import { factsOf, shown, undecided } from "./signals.js";
import { LIGHT, PANEL, readKept, rewriteKept } from "./store.js";

// By channel.
let lights = {};
let panels = {};
// What could not be written stays in this page only.
let hasUnwritten = false;

export function forgetSignals(id) {
  const remove = kept => {
    delete kept[id];
  };
  lights = rewriteKept(LIGHT, remove) || lights;
  panels = rewriteKept(PANEL, remove) || panels;
}

// The light.

// The last light that Wink Cloud confirmed for this device, or null.
export function known(ch) {
  const { deviceID } = factsOf(ch);
  const kept = lights[c.channelID(ch)];
  return kept && (!deviceID || kept.deviceID === deviceID) ? kept : null;
}

export function keepLight(ch) {
  const id = c.channelID(ch);
  if (!c.sealed(ch) || !id) return;
  const { pairing, link, deviceID } = factsOf(ch);
  const isGone = pairing === "revoked" || pairing === "unpaired";
  const isConfirmed = pairing === "paired" && link?.reached && !undecided(ch);
  if (!isGone && !isConfirmed) return;
  const { light, since, reason, agent } = shown(ch);
  const value = isGone ? undefined : { light, since, reason, deviceID, agent: light === "attended" ? agent : undefined };
  if (isGone && panels[id]) {
    readPanels();
    delete panels[id];
    writePanels();
  }
  if (JSON.stringify(value) === JSON.stringify(lights[id])) return;
  readLights();
  if (isGone) delete lights[id];
  else lights[id] = value;
  try {
    localStorage.setItem(LIGHT, JSON.stringify(lights));
  } catch {
    // Full: the next page checks again.
  }
}

function readLights() {
  try {
    lights = JSON.parse(localStorage.getItem(LIGHT) || "{}") || {};
  } catch {
    // As it was.
  }
}

// The panel.

export function panelOf(ch) {
  const { deviceID, restoringLink } = factsOf(ch);
  const panel = panels[c.channelID(ch)];
  const id = deviceID || (restoringLink && known(ch)?.deviceID);
  return panel && id && panel.deviceID === id ? panel : null;
}

export function keepPanel(ch, values) {
  const { pairing, deviceID } = factsOf(ch);
  const id = c.channelID(ch);
  if (!id || pairing !== "paired" || !deviceID) return;
  readPanels();
  panels[id] = { ...(panelOf(ch) || { deviceID }), ...values };
  writePanels();
}

// Another tab may have written it since.
function readPanels() {
  if (hasUnwritten) return;
  try {
    panels = JSON.parse(localStorage.getItem(PANEL) || "{}") || {};
  } catch {
    // As it was.
  }
}

function writePanels() {
  try {
    localStorage.setItem(PANEL, JSON.stringify(panels));
    hasUnwritten = false;
  } catch {
    hasUnwritten = true;
  }
}

export function setUpKeptSignals() {
  lights = readKept(LIGHT) || {};
  readPanels();
  window.addEventListener("storage", ({ key }) => {
    if (key === PANEL) readPanels();
  });
}
