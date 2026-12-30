// An id, «20260131T101500Z-1a2b», the time it holds, and how that time is judged (docs/SEALED-FORMAT.md#clocks).
import { ascii } from "./bytes.mjs";
import { Malformed } from "./format.mjs";

const MINUTE = 60 * 1000;
const DAY = 24 * 3600 * 1000;

// Wink Cloud's clock allowance, either way.
export const ALLOWANCE = 10 * MINUTE;
// The longest time to keep of any plan, and how long each one keeps what nobody collects.
export const RETENTION = 7 * DAY;
export const PLAN_KEEP = { free: DAY, paid: RETENTION };
// Wink Cloud's window behind its clock.
export const WINDOW = RETENTION + ALLOWANCE;
// How far a reader's clock may be from Wink Cloud's and lose nothing.
const MARGIN = DAY;
export const READER_BEHIND = WINDOW + MARGIN;
export const READER_AHEAD = ALLOWANCE + MARGIN;

export const ID_PATTERN = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}$/;
export const ID_LENGTH = 21;
// In the place of an id that there is not.
export const ZERO_ID = new Uint8Array(ID_LENGTH);

// The time an id holds, in milliseconds; NaN when it is not a real UTC time.
export function idTime(id) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-/.exec(id);
  if (!match) return Number.NaN;
  const [year, month, day, hours, minutes, seconds] = match.slice(1).map(Number);
  const time = Date.UTC(year, month - 1, day, hours, minutes, seconds);
  const date = new Date(time);
  const isDate = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  const isHour = date.getUTCHours() === hours && date.getUTCMinutes() === minutes && date.getUTCSeconds() === seconds;
  return isDate && isHour ? time : Number.NaN;
}

export const isID = id => typeof id === "string" && ID_PATTERN.test(id) && Number.isFinite(idTime(id));

export function idBytes(id) {
  if (id == null) return ZERO_ID;
  if (!isID(id)) throw new Malformed("id");
  return ascii(id);
}

// When Wink Cloud deletes an envelope nobody collected: the plan's time after it arrived, or the id's time
// plus Wink Cloud's window, whichever comes first.
export const expiresAt = (arrived, id, keep) => Math.min(arrived + keep, idTime(id) + WINDOW);
