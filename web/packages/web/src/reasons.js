// Why a task failed, in Wink's language: the host's own reasons by their code; the agent's words, and a code this
// version does not know, as they came (docs/PROTOCOL.md#receipt). iOS's `Receipt.said` says the same.
import { L } from "./text.js";

const FAILED = {
  text_too_long: "This message exceeds the character limit.",
  attachment_invalid: "The attachment could not be verified. Send it again.",
  attachment_too_large: "The file is too large. Try a smaller attachment.",
  recording_too_long: "This recording exceeds the duration allowed by your plan.",
  attachment_unreadable: "The attachment could not be read. Send it again.",
  conversation_unknown: "The conversation could not go on. Send a new instruction.",
  host_outdated: "Wink on the computer is older than this app and could not read the task. Update it, then send the task again.",
  task_damaged: "The task arrived damaged. Send it again.",
  task_unreadable: "Wink on the computer could not read the task. Send it again; if it fails again, update Wink there and here.",
  cancelled: "Cancelled.",
  agent_stopped: "The agent stopped before finishing.",
  agent_interrupted: "Wink restarted on the computer and the agent was interrupted.",
  host_stopped: "Wink was stopped on the computer while the agent worked.",
};

export function reasonOf({ code, reason, detail }) {
  if (!Object.hasOwn(FAILED, code)) return reason;
  const said = L(FAILED[code]);
  return typeof detail === "string" && detail ? said + " " + L(detailWords(code, detail), detail) : said;
}

function detailWords(code, detail) {
  if (code !== "cancelled") return "Its log: %@";
  return detail.includes(", ") ? "Its branches %@ are kept." : "Its branch %@ is kept.";
}
