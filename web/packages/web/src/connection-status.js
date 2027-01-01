// The state of each part in Connections: the channel, Wink Cloud, the computer and the agent.
import { refreshAliases, resetAliases } from "./aliases.js";
import { c } from "./config.js";
import { connections, field, sheetSession, valid } from "./connections.js";
import { copy } from "./copy.js";
import { icon, SPINNER } from "./icons.js";
import { known, panelOf } from "./kept-signals.js";
import { drawIn } from "./page-policy.js";
import { showPairing } from "./pairing.js";
import { showRoundTrip } from "./round-trip.js";
import { factsOf, heldLight, signalCounts, undecided } from "./signals.js";
import { hourCycle, L } from "./text.js";
import { refreshUsage } from "./usage.js";

// Each shows the state of its part.
let channelRow;
let signedRow;
let cloudRow;
let computerRow;
let agentRow;
let channelButton;
let deviceButton;

// The rows.

// Adds a row, and gives what changes it: its words, whether it is well (null: neither well nor bad) and whether it waits.
function statusLine(label, { hasDot = true, group = ".network", row = document.createElement("div") } = {}) {
  drawIn(row, "<span></span><small></small><i aria-hidden='true'></i>");
  const [name, state, indicator] = row.children;
  name.textContent = label;
  indicator.hidden = !hasDot;
  row.classList.add("status-row");
  field(group).append(row);
  return (words, isWell, isWaiting = false) => {
    write(state, words);
    if (isWaiting !== indicator.classList.contains("spin")) {
      indicator.classList.toggle("spin", isWaiting);
      drawIn(indicator, isWaiting ? SPINNER : "");
    }
    indicator.style.background = isWaiting ? "transparent" : colorOf(isWell);
  };
}

function colorOf(isWell) {
  if (isWell == null) return "var(--wk-warning)";
  return isWell ? "var(--wk-success)" : "var(--wk-icon-muted)";
}

// Leaves alone a text that does not change, so that it is not read aloud again.
function write(element, words) {
  if (element.textContent !== words) element.textContent = words;
}

function copyButton(row, label, value) {
  const button = document.createElement("button");
  button.className = "copyID";
  let timer;
  function paint(isCopied) {
    drawIn(button, icon(isCopied ? "check" : "copy", 18, undefined, 2));
    button.title = isCopied ? L("Copied") : label;
    button.setAttribute("aria-label", button.title);
  }
  function reset() {
    clearTimeout(timer);
    paint(false);
  }
  paint(false);
  button.onclick = async () => {
    const session = sheetSession;
    const id = value();
    if (!id) return;
    const isCopied = await copy(id, connections);
    if (!isCopied || !valid(session) || id !== value()) return;
    paint(true);
    clearTimeout(timer);
    timer = setTimeout(() => paint(false), 1500);
  };
  connections.addEventListener("close", reset);
  button.addEventListener("reset", reset);
  row.insertBefore(button, row.querySelector("code"));
  return button;
}

export function setUpRows() {
  channelRow = statusLine(L("Project"), { hasDot: false, group: ".linkRows" });
  channelButton = copyButton(field(".linkRows .status-row"), L("Copy project ID"), () => c.channelID(c.channel()));
  deviceButton = copyButton(field(".device"), L("Copy device ID"), () => field(".device code").textContent);
  signedRow = statusLine(L("Last signed signal"), { hasDot: false, group: ".signals" });
  cloudRow = statusLine("Wink Cloud", { row: field(".pairAction") });
  computerRow = statusLine(L("Computer"));
  agentRow = statusLine(L("Agent"));
  field(".network small").setAttribute("aria-live", "polite");
}

// When Wink Cloud last answered, with its day when it was not today.
export function showChecked(at) {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date().toDateString();
  field("time").textContent = date.toLocaleString("en", {
    hour: "numeric",
    minute: "2-digit",
    hourCycle,
    ...(!isToday && { month: "short", day: "numeric" }),
  });
}

// What they say.

// Shows all that is known now of the channel of the sheet.
export function showStatus(session) {
  if (session !== sheetSession) return;
  if (!valid(session)) {
    connections.close();
    return;
  }
  const facts = factsOf(session.ch);
  const isPaired = facts.pairing === "paired";
  const restoredID = facts.restoringLink ? known(session.ch)?.deviceID || null : null;
  const deviceID = isPaired ? facts.deviceID : restoredID;

  if (session.deviceID !== deviceID) takeDevice(session, deviceID);
  refreshUsage(session, deviceID);
  refreshAliases(session);
  showHelp(facts);
  showDevice(session, facts, deviceID);
  showCloud(session, facts);
  const agent = showComputer(session, facts);
  showPairing(session, facts);
  field(".probe").disabled = (!!session.checking && !!session.asked) || !c.sealed(session.ch);
  showRoundTrip(session, facts, deviceID, agent);
}

// Even if the same ID comes back, a new pairing starts a new session.
function takeDevice(session, deviceID) {
  if (session.deviceID) session.checking = null;
  session.deviceID = deviceID;
  write(field("time"), "");
  resetAliases(session);
  deviceButton.dispatchEvent(new Event("reset"));
  session.fetching = session.usage = session.diagnostic = null;
  session.nextUsage = 0;
  if (session.running === "echo") session.running = false;
  field(".confirmed").textContent = field(".checks output").textContent = "";
}

function showHelp(facts) {
  let help = "";
  if (facts.link?.outdated) help = L("This app has an older version of Wink that Wink Cloud no longer takes. Update the app.");
  else if (facts.pairing === "pending" && !facts.restoringLink)
    help = L("Waiting for your computer to confirm pairing before sending tasks.");
  write(field(".pendingHelp"), help);
  field(".pendingHelp").hidden = !help;
}

function showDevice(session, facts, deviceID) {
  const panel = panelOf(session.ch);
  field(".device").hidden = !deviceID;
  write(field(".device code"), deviceID || "");

  const heardAgo = Date.now() - facts.attendance?.heard;
  const keptAgo = heldLight(session.ch) && panel?.signed ? Date.now() - new Date(panel.signed) : NaN;
  const signedAgo = Number.isFinite(heardAgo) ? heardAgo : keptAgo;
  const hasSignal = !!deviceID && signedAgo >= 0;
  field(".signals").hidden = !hasSignal;
  if (hasSignal) signedRow(timeAgo(signedAgo), null);

  if (deviceID && Number.isFinite(panel?.checked)) showChecked(panel.checked);
  else if (facts.resting) field("time").textContent = L("Not updated");
  const blocked = facts.blockedUntil > Date.now();
  const until = blocked && Number.isFinite(facts.blockedUntil);
  const reason = until ? L("Blocked until %@", new Date(facts.blockedUntil).toLocaleString()) : L("Blocked");
  const stale = panel?.usage?.resetAt <= Date.now();
  write(field(".blocked"), blocked ? reason : "");
  field(".blocked").hidden = !blocked;
  write(field(".staleBalance"), stale ? L("Balance not updated") : "");
  field(".staleBalance").hidden = !stale;
  const channelID = c.channelID(session.ch);
  channelRow(channelID?.slice(0, 8) || "—", null);
  channelButton.hidden = !channelID;
}

function timeAgo(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  let [size, unit] = [86400, "day"];
  if (seconds < 60) [size, unit] = [1, "second"];
  else if (seconds < 3600) [size, unit] = [60, "minute"];
  else if (seconds < 86400) [size, unit] = [3600, "hour"];
  return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-Math.floor(seconds / size), unit);
}

// What was last confirmed stays until a check answers (`session.probe`, the last answer) or the connection fails.
function showCloud(session, { pairing, link, restoringLink }) {
  const isPaired = pairing === "paired";
  const isDeciding = undecided(session.ch);
  const isLinked = isPaired || (pairing === "pending" && isDeciding);
  const isConfirmed = link?.reached && isPaired;
  const wasConfirmed = isDeciding && known(session.ch);

  if (navigator.onLine === false || session.probe === false) cloudRow(L("Offline"), false);
  else if (factsOf(session.ch).resting && isPaired) cloudRow(known(session.ch) ? L("Connected") : L("Not updated"), null);
  else if (link?.outdated) cloudRow(L("Update needed"), false);
  else if (isLinked && (isConfirmed || wasConfirmed)) cloudRow(L("Connected"), true);
  else if (isLinked && isDeciding) cloudRow(L("Connecting…"), null, true);
  else if (pairing === "pending" && !restoringLink) cloudRow(L("Pending"), null);
  else if (pairing === "revoked") cloudRow(L("Revoked"), false);
  else if (pairing === "unpaired") cloudRow(L("Not paired"), null);
  else cloudRow(L("Offline"), false);
}

// Shows the computer and the agent, and gives the state of the agent: "attended", "unattended", "echo" or none.
function showComputer(session, facts) {
  // What was last confirmed stays until the network answers again.
  const held = heldLight(session.ch);
  const computer = held ? computerOfLight(held.light) : computerOfFacts(session, facts);
  if (computer === "verified") computerRow(L("Verified"), !facts.resting);
  else if (computer === "disconnected") computerRow(L("Disconnected"), false);
  else computerRow(L("Unknown"), null);

  const agent = computer === "verified" ? held?.light || agentOf(facts.attendance) : "";
  const name = held ? held.agent : facts.attendance?.agent;
  if (agent === "attended") agentRow(name || L("Available"), !facts.resting);
  else if (agent === "echo") agentRow(L("Echo · no AI"), null);
  else agentRow(agent ? L("No agent") : L("Unknown"), null);
  return agent;
}

function computerOfLight(light) {
  if (light === "disconnected") return "disconnected";
  return ["attended", "unattended", "echo"].includes(light) ? "verified" : "";
}

function computerOfFacts(session, { pairing, link, connected }) {
  if (!link?.reached) return "";
  if (pairing === "paired" && connected && signalCounts(session.ch)) return "verified";
  const isUnlinked = ["revoked", "unpaired"].includes(pairing);
  return connected === false && !isUnlinked ? "disconnected" : "";
}

function agentOf({ agent, attended }) {
  if (agent === "Echo" && attended === false) return "echo";
  return attended ? "attended" : "unattended";
}
