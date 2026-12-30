// What an answer of Wink Cloud means for a task or an edit.
import { ALLOWANCE, idTime, PLAN_KEEP } from "../sealed/ids.mjs";
import { isAccessRefusal } from "./relay.mjs";

const LATEST_DATE = 8_640_000_000_000_000;
const REFUSALS = {
  withdrawn: "withdrawn",
  over_cap: "overCap",
  too_many_open: "tooManyOpen",
  too_large: "tooLarge",
  file_too_large: "tooLarge",
  media_too_long: "tooLarge",
  invalid_media: "invalidMedia",
  inactive: "notActive",
  revoked: "notPaired",
  not_enrolled: "notPaired",
};

const MEDIA_REFUSALS = ["invalid_media", "file_too_large", "media_too_long"];
const CAPS = ["day", "month", "recordings", "weekly_media", "weekly_text", "service_media", "service_tasks"];

export const iso = time => (Number.isSafeInteger(time) && Math.abs(time) <= LATEST_DATE ? new Date(time).toISOString() : undefined);

// How far ahead of this clock Wink Cloud's is, in seconds.
const clockOffset = (data, now) => (data.now - now) / 1000;
const uncertain = code => ({ refused: "uncertain", code });

// `envelope`: whether the envelope left in this attempt; `repeated`: whether it had left in an earlier one.
export function outcome(error, { id, edit, withdrawal, repeated, envelope, pairedAt, now = Date.now() }) {
  const { code, status } = error;
  if (!status || status >= 500 || status === 401) return "unreachable";
  // Access is checked separately. Keep the pending bytes and id until the relay accepts the device again.
  if (isAccessRefusal(error)) return "unreachable";
  const data = error.data ?? {};
  const isTask = !edit && !withdrawal;
  const isSentTask = Boolean(isTask && envelope);

  if (code === "id_too_old" || (status === 422 && isSentTask)) {
    return tooOld({ code, status, data }, { id, now, isTask, isSentTask, repeated });
  }
  // An envelope that went before with no answer may be at the relay, whatever it says now.
  // Never turn a lost acceptance into a fresh send.
  if (isSentTask && repeated && MEDIA_REFUSALS.includes(code)) return uncertain(code);
  if (code === "not_waiting") return "taken";
  if (code === "unknown" && !isTask) {
    const mayBeOfAnotherLink = withdrawal && (!pairedAt || idTime(id) <= pairedAt + ALLOWANCE);
    return mayBeOfAnotherLink ? { refused: "notPaired" } : "gone";
  }
  if (code === "bad_time") {
    const isClockOff = Number.isSafeInteger(data.now) && Math.abs(data.now - now) > ALLOWANCE;
    return isSentTask && !repeated && isClockOff ? { newID: true, clockOffset: clockOffset(data, now) } : "gone";
  }
  // An exact repeat gets 200, even after a lost response.
  if (isSentTask && status === 409 && code === "id_taken") return { newID: true };
  if (isSentTask && code === "bad_file") {
    if (repeated) return uncertain(code);
    return status === 400 && data.error === code ? { refused: "badFile", code } : "gone";
  }
  if (status === 429 && code === "file_budget") {
    return {
      refused: "overCap",
      code,
      cap: repeated && envelope ? "filesReplay" : "files",
      retryAt: iso(data.retryAt) ?? nextMidnight(now),
    };
  }
  if (code === "over_cap" && data.cap === "space") return { refused: "tooManyOpen", code, cap: "space" };
  const answer = { refused: REFUSALS[code] || "other", code, retryAt: iso(data.retryAt) };
  if (code === "over_cap" && CAPS.includes(data.cap)) answer.cap = data.cap;
  return answer;
}

// The relay counts from when it takes a task, however long ago it was written: one it never had goes again with a
// new id. It remembers what it took for a day at the least, so a younger id was never taken.
function tooOld({ code, status, data }, { id, now, isTask, isSentTask, repeated }) {
  const isSaidOfIt = status === 422 && data.error === code && isSentTask;
  const age = Number.isSafeInteger(data.now) ? data.now - idTime(id) : 0;
  const wasNeverTaken = !repeated || age < PLAN_KEEP.free - ALLOWANCE;
  if (isSaidOfIt && age > ALLOWANCE && wasNeverTaken) return { newID: true, clockOffset: clockOffset(data, now) };
  // A malformed 422 must not fall through to a retry or automatic ID replacement.
  if (repeated && isTask) return uncertain(code);
  if (!isSaidOfIt || code !== "id_too_old") return "gone";
  return { refused: "idTooOld", code, ...(iso(data.now) && { clockOffset: clockOffset(data, now) }) };
}

// Without a deadline, a budget opens at midnight UTC.
function nextMidnight(now) {
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  return midnight.toISOString();
}
