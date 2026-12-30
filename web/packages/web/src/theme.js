// Light or dark, and the size of the letters.
import { $, stage } from "./dom.js";
import { SCHEME } from "./style.js";

export const INK_WIDTH = 3;
export let ACCENT;
let dark;

// The value of one of the style's tokens.
export const token = name => getComputedStyle(stage).getPropertyValue(name).trim();

// The letters follow the size chosen in the browser or, on an iPhone or iPad, in the system; never the page's own,
// which many pages change for themselves. Up to a point, so the bar and the panels keep their shape. True when they changed.
export function letters() {
  const probe = $(".safe");
  const isAppleTouch = navigator.maxTouchPoints > 1 && window.CSS?.supports?.("font", "-apple-system-body");
  if (isAppleTouch) probe.style.font = "-apple-system-body";
  const ratio = parseFloat(getComputedStyle(probe).fontSize) / (isAppleTouch ? 17 : 16);
  const size = Math.min(1.25, Math.max(0.82, ratio)) || 1;
  if (stage.style.getPropertyValue("--wk-size") === String(size)) return false;
  stage.style.setProperty("--wk-size", size);
  return true;
}

// The scheme (SCHEME, in style.js): one class on the stage picks the tokens.
function applyScheme() {
  stage.classList.toggle("dark", SCHEME === "dark" || (SCHEME === "system" && dark.matches));
}

// Whether whoever uses it asked for less motion.
export const prefersStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function setUpTheme() {
  dark = matchMedia("(prefers-color-scheme: dark)");
  letters();
  applyScheme();
  if (SCHEME === "system") dark.addEventListener("change", applyScheme);
  ACCENT = token("--wk-accent") || "#FF3D8B";
}
