// How much fits in a message: what Wink Cloud lets through on each channel, and what is left of it as one writes.
import { c } from "./config.js";
import { $ } from "./dom.js";
import { L } from "./text.js";

// The limits until the first session brings its own (docs/PROTOCOL.md#what-a-message-may-measure).
export const bootstrap = Object.freeze({
  textCharacters: 280,
  textBytes: 5000,
  textWireBytes: 10000,
  video: 8000000,
  screenshot: 5000000,
  audio: 1000000,
  videoSeconds: 45,
  audioSeconds: 60,
});
export const policies = new Map();
export const policy = (ch = c.channel()) => policies.get(ch) || bootstrap;
let graphemes;
const textBytes = new TextEncoder();
const bytesLeft = value => policy().textBytes - textBytes.encode(value).length;
export function textLeft(value = "") {
  const remainingBytes = bytesLeft(value);
  return remainingBytes < 0 ? remainingBytes : charactersLeft(value);
}

function charactersLeft(value) {
  let left = policy().textCharacters;
  for (const _ of graphemes.segment(value)) left--;
  return left;
}

export function countText(field, hidden) {
  const bytes = bytesLeft(field.value);
  const characters = charactersLeft(field.value);
  const showBytes = characters >= 0 && bytes < characters;
  const left = showBytes ? bytes : characters;
  const counter = $("#" + field.getAttribute("aria-describedby"));
  const error = $("#" + counter.id + "-error");
  error.hidden = hidden || bytes >= 0;
  if (!error.hidden) error.textContent = L("This message exceeds the byte limit.");
  counter.hidden = hidden;
  const unit = showBytes ? L("Bytes remaining") : L("Characters remaining");
  const label = unit + " " + left;
  if (counter.title !== label) {
    counter.title = label;
    counter.setAttribute("aria-label", label);
    const number = left <= 20 ? String(left) + (showBytes ? " B" : "") : "";
    counter.querySelector("span").textContent = number;
    counter.style.setProperty("--balance-size", Math.min(11, 38 / Math.max(1, number.length)) + "px");
    // Use the circle's own coordinates. A non-scaling stroke with pathLength
    // made the small ring appear full before the countdown on WebKit.
    const arc = counter.querySelector(".arc");
    const length = 2 * Math.PI * arc.r.baseVal.value;
    const limit = showBytes ? policy().textBytes : policy().textCharacters;
    arc.setAttribute("stroke-dasharray", length * (1 - Math.max(0, left) / limit) + " " + length);
    counter.classList.toggle("near", left <= 20);
    counter.classList.toggle("full", left <= 0);
    field.setAttribute("aria-invalid", String(left < 0));
  }
  return left < 0;
}

export function setUpLimits() {
  graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
}
