// The overlay, drawn from its state.
import { setBusy } from "./api.js";
import { renderBar } from "./bar-view.js";
import { composing } from "./card.js";
import { renderCard } from "./card-view.js";
import { c } from "./config.js";
import { connections } from "./connections.js";
import { canvas, root } from "./dom.js";
import { drawing } from "./draw.js";
import { settleFocus } from "./focus.js";
import { renderQueue, showingQueue } from "./inbox.js";
import { drawIn } from "./page-policy.js";
import { placePanels } from "./panels.js";
import { recording, requestingScreen } from "./record.js";
import { replying } from "./talk.js";
import { renderReply } from "./talk-view.js";
import { picking } from "./zone.js";

export function render() {
  const focused = root.activeElement; // before anything of it is hidden
  renderBar();
  renderCard();
  renderReply();
  renderQueue();
  placePanels();
  settleFocus(focused);
  canvas.classList.toggle("on", drawing);
}

// Draws it, and says whether anything of it is open.
export function update() {
  const isCapturing = !!recording || !!requestingScreen || picking();
  setBusy(connections.open || drawing || composing || showingQueue || !!replying || isCapturing);
  render();
}

// Fills an element, unless `key` says that it has that already.
export function face(element, key, html) {
  if (element.dataset.face === key) return;
  element.dataset.face = key;
  drawIn(element, html);
}

export const count = number => (number > 99 ? "99+" : String(number));

// Whether the computer takes a kind of attachment.
export const handles = (kind, ch = c.channel()) => !c.sealed(ch) || c.presenceOf(ch)?.handles?.[kind] === true;
