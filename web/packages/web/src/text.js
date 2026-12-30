// Texts, in English on any device: the words of the iOS SDK's catalog, with its %@ / %lld / %1$@ arguments.

// The hours as the browser writes them, whatever Wink's language.
export const { hourCycle } = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();

export function L(key, ...args) {
  let next = 0;
  return key.replace(/%(?:(\d+)\$)?(@|lld|d)/g, (_, position) => String(args[position ? Number(position) - 1 : next++] ?? ""));
}

export const capitalized = words => words.charAt(0).toUpperCase() + words.slice(1);

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

// Words as they go inside markup.
export const esc = words => String(words ?? "").replace(/[&<>"']/g, letter => ENTITIES[letter]);

// «1:05».
export function clock(seconds) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

// As iOS: one unit, written in Wink's language, once the first minute is whole.
export function ago(milliseconds) {
  const minutes = Math.floor(milliseconds / 60000);
  if (minutes < 1) return L("just now");
  if (minutes < 60) return L("%@ ago", inUnit(minutes, "minute"));
  return L("%@ ago", minutes < 1440 ? inUnit(minutes / 60, "hour") : inUnit(minutes / 1440, "day"));
}

const inUnit = (count, unit) =>
  new Intl.NumberFormat("en", {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: 0,
    roundingMode: "halfEven",
  }).format(count);
