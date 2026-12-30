// Copies words, also where the page has no clipboard.
import { stage } from "./dom.js";

export async function copy(words, container = stage) {
  try {
    await navigator.clipboard.writeText(words);
    return true;
  } catch {
    // Not on http: through a text area.
  }
  const area = document.createElement("textarea");
  area.value = words;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  container.appendChild(area);
  area.select();
  let isCopied = false;
  try {
    isCopied = document.execCommand("copy");
  } catch {
    // No copying here.
  }
  area.remove();
  return isCopied;
}
