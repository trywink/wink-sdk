// Why something was not sent, in words.
import { clockOffset } from "./ids.js";
import { policy } from "./limits.js";
import { hourCycle, L } from "./text.js";
import { due } from "./waiting.js";

const REFUSED = {
  notActive: "The Wink Cloud account is inactive.",
  notPaired: "Check the pairing in Wink settings.",
  cannotSeal: "Wink could not encrypt this task.",
  overCap: "The Wink Cloud upload limit was reached. Try a smaller attachment or send it later.",
  tooLarge: "The file is too large. Try a smaller attachment.",
  text_too_long: "This message exceeds the character limit.",
};

const FILE_LIMIT = "Daily file transfer limit · retries %@";
const LIMITS = {
  files: FILE_LIMIT,
  filesReplay: FILE_LIMIT,
  service_media: "Wink has paused new attachments for everyone. They return on %@. You can still send text.",
  service_tasks: "Wink has paused new tasks for everyone. They return on %@. You can continue open ones.",
  weekly_media: "Weekly media limit · renews %@",
  weekly_text: "Weekly text limit · renews %@",
  day: "Daily send limit · retries %@",
  month: "Monthly send limit · renews %@",
  recordings: "Recording limit · renews %@",
};

// Whether it ends there. With a time to come back, it is only held.
export const isRefusedForGood = result => result.is === "refused" && !result.retryAt;

// What is wrong with an attachment, by the relay's code.
export function mediaProblem(code) {
  if (code === "file_too_large") return L("The file is too large. Try a smaller attachment.");
  if (code === "media_too_long") {
    const { videoSeconds, audioSeconds } = policy();
    return L("Recordings can last up to %lld seconds and voice notes up to %lld seconds.", videoSeconds, audioSeconds);
  }
  if (code === "invalid_media") return L("Wink could not read this attachment. Try another file.");
  return undefined;
}

// A message over the relay's size is no fault of an attachment: it has words of its own.
export const tooLong = result => (isRefusedForGood(result) && result.code === "too_large") || undefined;

export const refusalText = result => (tooLong(result) ? L("This message is too long to send.") : mediaProblem(result.code));

// What the row keeps of a refusal for good, to say it by its code as iOS does (`Courier.refusalMessage`): never the
// other side's own words.
export function refusedAs(result) {
  if (!isRefusedForGood(result)) return undefined;
  return result.code === "text_too_long" ? result.code : result.reason || "other";
}

export const refusedText = why => L(Object.hasOwn(REFUSED, why) ? REFUSED[why] : "Wink Cloud rejected the request.");

// The relay speaks UTC. Show the opening day as well as the hour in this browser's time zone.
export function localDate(milliseconds) {
  const date = new Date(milliseconds - clockOffset * 1000);
  return date.toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle });
}

export const fileBudget = ({ cap }) => cap === "files" || cap === "filesReplay";
export const fileBudgetNotice = () => L("Daily file transfer quota reached. Your attachment is kept.");

// Which limit holds one that waits, and until when.
export function capNotice(item) {
  if (!item.cap || due(item) || !(item.unsent || item.changed)) return "";
  const words = Object.hasOwn(LIMITS, item.cap) ? LIMITS[item.cap] : "Send limit · retries %@";
  return L(words, localDate(item.notBefore));
}
