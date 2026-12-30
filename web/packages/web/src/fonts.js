// The fonts (SPECS.md: Inter Regular, Medium, SemiBold; Space Grotesk Bold). @font-face does not work inside a shadow
// root, so they go into the page under names only the overlay uses; the page's own fonts are untouched.
import { Wink } from "./api.js";
import { SCRIPT } from "./script.js";

export function loadFonts() {
  if (Wink.fonts === false || [...document.fonts].some(font => font.family.replace(/"/g, "") === "Wink Inter")) return;
  let base;
  try {
    base = new URL(Wink.fonts ? String(Wink.fonts).replace(/\/?$/, "/") : "fonts/", SCRIPT || location.href).href;
  } catch {
    return;
  }
  for (const [family, weight, file] of [
    ["Wink Inter", 400, "Inter-Regular"],
    ["Wink Inter", 500, "Inter-Medium"],
    ["Wink Inter", 600, "Inter-SemiBold"],
    ["Wink Space Grotesk", 700, "SpaceGrotesk-Bold"],
  ])
    document.fonts.add(new FontFace(family, `url("${base}${file}.woff2") format("woff2")`, { weight: String(weight), display: "swap" }));
}
