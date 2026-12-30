// What is known of the connection, for each channel: the pairing, the computer and the agent.
import { c } from "./config.js";
import { known } from "./kept-signals.js";
import { L } from "./text.js";
import { ATTENDED, DAY, LISTENING } from "./time.js";

// How long the computer's last signal counts while it stays connected. It says it again when it changes, when it reconnects,
// and on demand when a device returns.
const SIGNAL = DAY;
// The agent's word comes a moment after the connection.
export const SETTLE = 10_000;
const LIGHT_WORDS = {
  checking: "Checking…",
  echo: "Echo only",
  waiting: "Waiting for agent status",
  attended: "Online",
  unattended: "No agent",
  disconnected: "Computer offline",
};

// The light's facts (docs/PROTOCOL.md#the-light) and the pairing, per channel, as the transport last said them.
export const facts = Object.create(null);

export function factsOf(ch) {
  facts[ch] ||= {};
  return facts[ch];
}

// Whether it can be used.

export const paused = ch => ["pending", "unpaired", "revoked"].includes(factsOf(ch).pairing);

// A draft can stay local until the device is paired and the connection returns. While it is being checked, as it was
// the last time Wink Cloud confirmed it: no button changes until the answer. What is sent meanwhile is kept in the
// browser and goes when there is a connection.
export function unavailable(ch) {
  if (!c.sealed(ch)) return false;
  if (factsOf(ch).resting && !paused(ch)) return navigator.onLine === false;
  const kept = undecided(ch) && known(ch);
  if (kept) return ["offline", "disconnected"].includes(kept.light);
  const { link, connected } = factsOf(ch);
  return paused(ch) || link?.reached === false || connected === false || navigator.onLine === false;
}

// Lost: what the page says. Until the first check ever answers the send only waits, with no alarm.
export const lost = ch => unavailable(ch) && (!undecided(ch) || !!known(ch));

// A reply to an existing conversation can wait locally during a cut. A new task still needs a connection.
export function canQueueReply(ch) {
  const { pairing, restoringLink, link } = factsOf(ch);
  return (pairing === "paired" || restoringLink) && !link?.outdated && lost(ch);
}

// A reply saved during a cut waits for fresh confirmation of both ends, including after a page reload.
export function readyForReplies(ch) {
  const { link, connected, resting, needsHost } = factsOf(ch);
  return !document.hidden && !resting && !needsHost && link?.reached === true && connected === true && !unavailable(ch);
}

export const cannotReply = ch => unavailable(ch) && !canQueueReply(ch);

// Whether Wink Cloud has still to answer.
export function undecided(ch = c.channel()) {
  const { link, connected, restoringLink } = factsOf(ch);
  if (!c.sealed(ch) || navigator.onLine === false || (paused(ch) && !restoringLink)) return false;
  if (!link) return true;
  return link.reached ? connected == null : !!link.trying;
}

// Whether the computer can be reached: from the light's facts when a transport says them, else its presence.
export function listening(ch = c.channel()) {
  const { link, connected, attendance } = factsOf(ch);
  if (link && !link.reached) return false;
  if (connected != null || attendance) return connected === true;
  const presence = c.presenceOf(ch);
  return !!presence && Date.now() - Date.parse(presence.lastSeen) < LISTENING;
}

// The computer's last signal counts for a day from when it arrived, and not if it was said on an earlier connection
// of the computer's. The time it signed only orders one after another: its clock may be far from this one.
export function signalCounts(ch) {
  const { attendance, speaksFrom = 0 } = factsOf(ch);
  const age = Date.now() - attendance?.heard;
  return age >= 0 && age < SIGNAL && attendance.heard >= speaksFrom;
}

// The light.

// The traffic light: «offline» (red) without the computer; «unattended» (amber) when it takes the tasks in and no agent
// takes them from it; «attended» (green) with an agent waiting for tasks or at work in the last 5 minutes. When the host
// says neither, connected is attended. The sealed channel also distinguishes a disconnected host from a lost relay link.
function attention(ch) {
  const { link, connected, attendance } = factsOf(ch);
  const isSealed = c.sealed(ch);
  if (isSealed && link?.reached && connected === false) return "disconnected";
  if (!listening(ch)) return "offline";
  if (attendance) {
    if (isSealed && !signalCounts(ch)) return "waiting";
    if (isSealed && attendance.agent === "Echo" && attendance.attended === false) return "echo";
    return attendance.attended ? "attended" : "unattended";
  }
  if (connected != null) return isSealed ? "waiting" : "attended";
  return presenceLight(c.presenceOf(ch));
}

function presenceLight({ agentSeen, waiting }) {
  if (waiting === true) return "attended";
  const seenAt = agentSeen ? Date.parse(agentSeen) : Number.NaN;
  if (Number.isNaN(seenAt)) return waiting == null ? "attended" : "unattended";
  return Date.now() - seenAt < ATTENDED ? "attended" : "unattended";
}

// The last light confirmed, while it is the one to show: until Wink Cloud answers or the attempt fails, and until
// the agent has had time to say it is there.
export function heldLight(ch) {
  const kept = known(ch);
  if (!kept || undecided(ch) || factsOf(ch).resting) return kept;
  const { heard, reachedAt } = factsOf(ch);
  const saidSomething = ["attended", "unattended", "echo"].includes(kept.light);
  const isSettling = heard === false && Date.now() - reachedAt < SETTLE;
  return attention(ch) === "waiting" && saidSomething && isSettling ? kept : null;
}

// The light shown is the last one Wink Cloud confirmed until it answers again or the attempt fails:
// opening the page never passes through red. For the eyes only: what is sent and taken as received goes by the facts.
export function shown(ch = c.channel()) {
  const held = heldLight(ch);
  if (held) return held;
  if (undecided(ch)) return { light: "checking" };
  const { since, attendance } = factsOf(ch);
  return { light: attention(ch), since, reason: attendance?.reason, agent: attendance?.agent };
}

export function lightWords(light) {
  if (Object.hasOwn(LIGHT_WORDS, light)) return L(LIGHT_WORDS[light]);
  if (factsOf(c.channel()).link?.outdated) return L("Update needed");
  return L(c.sealed(c.channel()) ? "Wink Cloud unreachable" : "Offline");
}
