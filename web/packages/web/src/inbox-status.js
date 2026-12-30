// The connection at the top of the Inbox: this device, Wink Cloud, the computer and the agent.
import { c } from "./config.js";
import { $ } from "./dom.js";
import { known, panelOf } from "./kept-signals.js";
import { localDate } from "./refusals.js";
import { factsOf, lightWords, paused, shown } from "./signals.js";
import { L } from "./text.js";
import { queueQuota, sayConnection, setQuota } from "./usage.js";

const LIGHTS = ["attended", "unattended", "echo", "waiting", "offline", "disconnected", "checking"];
const AGENT_WORDS = { attended: "Ready", unattended: "Inactive", echo: "Echo only", waiting: "Checking" };
const PAIRING_WORDS = { pending: "Pending", revoked: "Revoked" };

export function renderStatus() {
  const presence = $(".presence");
  const status = statusOf(c.channel());
  for (const light of LIGHTS) presence.classList.toggle(light, light === status.light);
  presence.classList.toggle("sealed", status.isSealed);
  presence.classList.toggle("needs-link", status.needsLink);
  const { hasRelay, hasComputer, hasAgent, resting } = status;
  presence.classList.toggle("resting", resting);
  // Each piece of the drawing, from this device to the agent.
  const pieces = presence.querySelectorAll(":scope > svg, :scope > .cloud, :scope > .linkage, .host-pair > *");
  [hasRelay, hasRelay, hasRelay, hasRelay && hasComputer, hasComputer, hasAgent, hasAgent].forEach((isActive, index) => {
    pieces[index].classList.toggle("active", isActive);
  });
  const last = panelOf(status.channel)?.checked;
  const problem = resting ? (Number.isFinite(last) ? L("Last connection") + " · " + localDate(last) : L("Not updated")) : problemOf(status);
  presence.setAttribute("aria-description", L("Wink · Connections"));
  presence.title = problem || L("Connected to %@", c.agentName());
  sayConnection(resting ? problem + ". " + spoken(status) : spoken(status));
  setQuota(queueQuota.textContent);
  const line = $(".why");
  line.hidden = !problem;
  line.textContent = problem;
}

function statusOf(channel) {
  const facts = factsOf(channel);
  const isSealed = c.sealed(channel);
  // Only a confirmed path for this device can describe a paired channel at rest.
  const resting = !!facts.resting && facts.pairing === "paired";
  const view = resting ? (facts.deviceID && known(channel)) || { light: "checking" } : shown(channel);
  const { light } = view;
  const needsLink = isSealed && paused(channel) && !facts.restoringLink;
  const hasComputer = !needsLink && !["offline", "disconnected", "checking"].includes(light);
  const isRelayReached = hasComputer || light === "disconnected" || (!resting && !isSealed && !!facts.link?.reached);
  const hasRelay = !needsLink && isRelayReached;
  return {
    channel,
    facts,
    isSealed,
    resting,
    view,
    light,
    needsLink,
    hasRelay,
    hasComputer,
    hasAgent: hasComputer && light === "attended",
  };
}

// What is wrong with the connection, or nothing.
function problemOf(status) {
  const { channel, facts, isSealed, view, light, needsLink } = status;
  if (facts.pairingError) return facts.pairingError;
  if (needsLink) return L(PAIRING_WORDS[facts.pairing] || "Not paired");
  const presence = c.presenceOf(channel);
  switch (light) {
    case "attended":
      return "";
    case "disconnected":
      return Number.isFinite(view.since) ? L("Computer offline since %@", localDate(view.since)) : L("Your computer has never connected");
    case "waiting":
    case "echo":
    case "checking":
      return lightWords(light);
    case "unattended":
      return view.reason || presence?.reason || L("Your computer is connected, but %@ is not listening", c.agentName());
  }
  if (isSealed) return L(facts.link?.outdated ? "Update the app to use Wink Cloud" : "Can’t reach Wink Cloud");
  const lastSeen = Date.parse(presence?.lastSeen);
  if (!Number.isFinite(lastSeen)) return L("Your computer has never connected");
  const minutes = Math.max(1, Math.round((Date.now() - lastSeen) / 60000));
  return L("No contact with your computer for %@", minutes + " min");
}

// Read as on iOS: the three states, one by one.
function spoken({ light, needsLink, hasRelay, hasComputer }) {
  const missing = (isUnknown, otherwise) => (isUnknown ? "Unknown" : otherwise);
  const relay = hasRelay ? "Online" : missing(light === "checking" && !needsLink, "Offline");
  const computer = hasComputer ? "Online" : missing(light !== "disconnected" || needsLink, "Offline");
  const agent = (hasComputer && AGENT_WORDS[light]) || "Unknown";
  const ends = `${L("This device")} ↔ ${L("Wink Cloud")}, ${L(relay)}.`;
  return `${ends} ${L("Computer")}, ${L(computer)}. ${L("Agent")}, ${L(agent)}.`;
}
