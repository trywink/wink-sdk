import { Wink } from "@wink/api.js";
import { connections } from "@wink/connections.js";
import { $, bar, card, mark, opt, pill, root } from "@wink/dom.js";
import { drawing } from "@wink/draw.js";
import { foldBar, open } from "@wink/mark.js";
import { pageFree, panelOpen } from "@wink/panels.js";
import { recording, requestingScreen } from "@wink/record.js";
import { update } from "@wink/render.js";
import { viewer } from "@wink/viewer.js";
import { picking } from "@wink/zone.js";
import { listen } from "./native.mjs";

listen(
  async ({ app, metadata }) => {
    Wink.screen(metadata);
    if (!app) return;
    let stage = "web-crypto";
    try {
      if (!crypto.subtle) throw Error();
      stage = "ed25519";
      // Older Android System WebViews can show the UI but cannot make the SDK's non-exportable signing key.
      await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
      stage = "web-locks";
      if (!navigator.locks) throw Error();
      stage = "indexeddb";
      if (!window.indexedDB) throw Error();
      stage = "startup";
      await Wink.start({ cloud: "https://cloud.trywink.dev" });
      watchControls();
    } catch {
      window.WinkAndroid.postMessage("unsupported:" + stage);
    }
  },
  () => {
    if (open && !panelOpen()) {
      foldBar();
      update();
    }
  },
  dismiss,
);

function dismiss() {
  if (connections.open) {
    const dialog = $(".enrol[open]") || connections;
    if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
  } else if (picking() || panelOpen() || !viewer.hidden || requestingScreen) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  } else if (open) {
    foldBar();
    update();
  } else if (drawing) opt("draw").click();
  else recording?.stop();
}

// A gesture belongs to Wink only when it starts on a visible control, or when Wink takes the screen.
function regions() {
  if (drawing || picking() || (panelOpen() && !pageFree()) || connections.open || !viewer.hidden) return [[0, 0, 1, 1]];
  const boxes = [];
  for (const element of [mark, bar, pill, $(".bar .tip.rec"), pageFree() && card]) {
    if (!element || getComputedStyle(element).pointerEvents === "none") continue;
    const rect = element.getBoundingClientRect();
    if (rect.width && rect.height)
      boxes.push([rect.left / innerWidth, rect.top / innerHeight, rect.right / innerWidth, rect.bottom / innerHeight]);
  }
  return boxes;
}

function watchControls() {
  let previous;
  const report = () => {
    const back = !!(connections.open || picking() || panelOpen() || !viewer.hidden || requestingScreen || open || drawing || recording);
    const next = JSON.stringify({ regions: regions(), back });
    if (previous !== next) window.WinkAndroid.postMessage(next);
    previous = next;
  };
  // A modal must own Back and outside touches before the next frame becomes visible.
  new MutationObserver(report).observe(root, { subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open"] });
  const resize = new ResizeObserver(report);
  for (const element of [mark, bar, pill]) resize.observe(element);
  root.addEventListener("transitionend", report);
  window.addEventListener("resize", report);
  report();
}
