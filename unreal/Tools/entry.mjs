import { Wink } from "../../web/packages/web/src/api.js";
import { sizeCanvas, strokes } from "../../web/packages/web/src/draw.js";
import { voice, voiceRequest } from "../../web/packages/web/src/voice.js";
import { needsDelivery } from "../../web/packages/web/src/sync.js";

// Require the SDK with local startup even when combining files from different checkouts.
if (typeof needsDelivery !== "function") throw Error("Unreal Engine needs a Wink SDK with local startup.");
window.Wink = Wink;
// Closing Draw leaves the strokes in place. Keep their frame until Send or Erase.
const busy = Wink.busy;
Wink.busy = () => busy() || strokes.length > 0 || !!voice || !!voiceRequest;
const screen = Wink.screen;
const viewport = () => document.getElementById("unreal-canvas")?.getBoundingClientRect();
let previous;
Wink.screen = values => {
  previous = viewport();
  screen({ ...values, engine: "Unreal Engine" });
};
Wink.screen();

// Ink uses window coordinates. Reposition it with the game pixels when the window changes size.
addEventListener("resize", () => {
  const box = viewport();
  if (!box?.width || !box.height) return;
  if (strokes.length && previous?.width && previous.height) {
    for (const stroke of strokes) {
      for (const point of stroke) {
        point[0] = box.left + ((point[0] - previous.left) * box.width) / previous.width;
        point[1] = box.top + ((point[1] - previous.top) * box.height) / previous.height;
      }
    }
    sizeCanvas();
  }
  previous = box;
});
