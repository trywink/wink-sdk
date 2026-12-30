// What is left of the plan: beside the connection in the Inbox, and in Connections.
import { field } from "./connections.js";
import { $ } from "./dom.js";
import { keepPanel, panelOf } from "./kept-signals.js";
import { L, hourCycle } from "./text.js";
import { DAY } from "./time.js";

function validQuota(value) {
  if (!value) return false;
  const { media, mediaLimit, messages, limit, resetAt } = value;
  const areWhole = [media, mediaLimit, messages, limit, resetAt].every(Number.isSafeInteger);
  const isRenewedSoon = resetAt > Date.now() && resetAt <= Date.now() + 7 * DAY;
  return areWhole && mediaLimit > 0 && limit > 0 && media >= 0 && messages >= 0 && isRenewedSoon;
}

// Clamp independently when one limit is lowered below its current usage.
function remainingUsage({ media, mediaLimit, messages, limit }) {
  return { mediaLeft: Math.max(0, mediaLimit - media), textLeft: Math.max(0, limit - messages) };
}

// In the Inbox.

// Beside the cloud of the connection: it is what Wink Cloud lets through. The button says it aloud.
export let queueQuota;
let connectionWords = "";

export function sayConnection(words) {
  connectionWords = words;
}

export function setQuota(value) {
  queueQuota.textContent = value;
  queueQuota.title = value && L("Weekly quota remaining") + ": " + value;
  $(".presence").setAttribute("aria-label", [connectionWords, queueQuota.title].filter(Boolean).join(" "));
}

function showQuota(value) {
  if (!validQuota(value)) {
    setQuota("");
    return;
  }
  const { mediaLeft, textLeft } = remainingUsage(value);
  const left = mediaLeft + textLeft;
  const percentage = Math.floor((100 * left) / (value.mediaLimit + value.limit));
  queueQuota.classList.toggle("low", percentage <= 20);
  setQuota((left && !percentage ? "<1" : percentage) + "%");
}

export function refreshInboxUsage(ch) {
  showQuota(panelOf(ch)?.usage);
}

export function takeUsage(ch, value) {
  if (validQuota(value)) keepPanel(ch, { usage: value });
  else if (value && value.limit == null && value.mediaLimit == null) keepPanel(ch, { usage: null });
}

// In Connections.

let showMedia;
let showMessages;
let resetLabel;

// A row with its bar. Gives what shows a balance in it.
function addBalance(label) {
  const row = document.createElement("div");
  const amount = document.createElement("small");
  const bar = document.createElement("progress");
  row.className = "balance";
  row.append(label, amount);
  bar.setAttribute("aria-label", label);
  field(".usage").append(row, bar);
  return (value, max) => {
    const words = value === 1 ? L("1 of %lld remaining", max) : L("%lld of %lld remaining", value, max);
    amount.textContent = words;
    bar.max = max;
    bar.value = value;
    bar.setAttribute("aria-valuetext", words);
  };
}

function showUsage(session, deviceID, value) {
  const { mediaLimit, limit, resetAt } = value;
  const { mediaLeft, textLeft } = remainingUsage(value);
  session.usage = { id: deviceID, resetAt };
  showMedia(mediaLeft, mediaLimit);
  showMessages(textLeft, limit);
  const reset = new Date(resetAt);
  const short = reset.toLocaleString("en", { weekday: "short", hour: "numeric", minute: "2-digit", hourCycle });
  const whole = reset.toLocaleString("en", { dateStyle: "full", timeStyle: "short", hourCycle });
  resetLabel.textContent = L("Resets %@", short);
  resetLabel.title = L("Resets %@", whole);
}

// `shownID`: also while the device is being restored, when only what was last heard can be shown.
export function refreshUsage(session, shownID) {
  const value = shownID && panelOf(session.ch)?.usage;
  const isCurrent = validQuota(value);
  field(".usageBlock").hidden = !isCurrent;
  if (isCurrent) showUsage(session, shownID, value);
}

export function setUpUsage() {
  queueQuota = $(".queueQuota");
  field(".usageTitle").textContent = L("Plan Limits");
  field(".usageNote").textContent = L("Shared across all channels and devices.");
  showMedia = addBalance(L("Media"));
  showMessages = addBalance(L("Text only"));
  resetLabel = document.createElement("small");
  const upgrade = document.createElement("a");
  upgrade.textContent = L("Upgrade");
  upgrade.href = "https://trywink.dev/";
  upgrade.target = "_blank";
  upgrade.rel = "noopener noreferrer";
  field(".usageHeading").append(upgrade);
  field(".usage").append(resetLabel);
}
