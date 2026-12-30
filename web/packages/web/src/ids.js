// The id of an instruction, which says when it was written: «20260131T101500Z-1a2b».

// How far this device's clock is off, in seconds, as the other side last said ({ newID, clockOffset }): ids are made
// with it until the page is left. It is also a fact the page may show.
export let clockOffset = 0;

// How far behind the relay's clock an id may be, in milliseconds: 7 days and 10 minutes.
const ID_WINDOW = (7 * 86400 + 600) * 1000;

export function setClockOffset(seconds) {
  clockOffset = seconds;
}

export function newID() {
  const time = new Date(Date.now() + clockOffset * 1000)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(2)), byte => byte.toString(16).padStart(2, "0")).join("");
  return time + "-" + suffix;
}

// The time an id says.
export function timeOf(id) {
  const [year, month, day] = [id.slice(0, 4), id.slice(4, 6), id.slice(6, 8)];
  const [hours, minutes, seconds] = [id.slice(9, 11), id.slice(11, 13), id.slice(13, 15)];
  return Date.parse(`${year}-${month}-${day}T${hours}:${minutes}:${seconds}Z`);
}

export const tooOld = id => timeOf(id) + ID_WINDOW < Date.now() + clockOffset * 1000;
