// The area marked again, on a still of what is shared.
import { stage } from "./dom.js";
import { icon } from "./icons.js";
import { drawIn } from "./page-policy.js";
import { cancelScreenRequest } from "./record.js";
import { stopSharing } from "./share.js";
import { L } from "./text.js";

const SMALLEST = 24;

export async function markOn(ticket, video) {
  const { panel, still, frame, confirm, close } = picker();
  const cleanup = ticket.cleanup;
  let abort;
  ticket.cleanup = () => {
    abort?.();
    panel.remove();
    cleanup();
  };
  still.width = video.videoWidth;
  still.height = video.videoHeight;
  still.getContext("2d").drawImage(video, 0, 0);
  stage.append(panel);
  panel.showModal();
  // It may be another window.
  close.onclick = panel.oncancel = () => {
    stopSharing();
    cancelScreenRequest();
  };
  const selection = await new Promise((resolve, reject) => {
    abort = reject;
    let region;
    watchMarking(still, frame, marked => {
      region = marked;
      confirm.disabled = !region;
    });
    confirm.onclick = () => {
      if (region) resolve(region);
    };
  });
  abort = null;
  panel.close();
  panel.remove();
  still.width = still.height = 0;
  // Let the selection dialog disappear from the shared surface.
  await new Promise(resolve => setTimeout(resolve, 300));
  return selection;
}

function picker() {
  const panel = document.createElement("dialog");
  panel.className = "enrol crop-picker";
  drawIn(
    panel,
    `<header><strong></strong><button class="x">${icon("close", 20)}</button></header>
    <div style="position:relative;width:fit-content;margin:12px auto;touch-action:none">
      <canvas style="display:block;max-width:100%;max-height:52dvh;touch-action:none"></canvas>
      <div hidden style="position:absolute;border:2px solid var(--wk-accent);pointer-events:none"></div>
    </div><button class="primary" disabled></button>`,
  );
  const still = panel.querySelector("canvas");
  const confirm = panel.querySelector(".primary");
  const close = panel.querySelector(".x");
  panel.querySelector("strong").textContent = L("Mark the area to record");
  close.setAttribute("aria-label", L("Close"));
  confirm.textContent = L("Record this area");
  return { panel, still, frame: still.nextElementSibling, confirm, close };
}

// Calls `mark` with the pixels marked with the finger, as [x, y, width, height], and with nothing as it starts again.
function watchMarking(still, frame, mark) {
  let start = null;
  const share = value => Math.max(0, Math.min(1, value));
  const pointOf = ({ clientX, clientY }) => {
    const box = still.getBoundingClientRect();
    return [share((clientX - box.left) / box.width), share((clientY - box.top) / box.height)];
  };
  const reset = () => {
    start = null;
    frame.hidden = true;
    mark(null);
  };
  still.onpointerdown = event => {
    if (start || !event.isPrimary || event.button !== 0 || event.buttons & ~1) return reset();
    reset();
    still.setPointerCapture(event.pointerId);
    const [x, y] = pointOf(event);
    start = { x, y, pointerId: event.pointerId };
  };
  still.onpointercancel = still.onlostpointercapture = event => {
    if (start?.pointerId === event.pointerId) reset();
  };
  still.onpointermove = still.onpointerup = event => {
    if (!start || start.pointerId !== event.pointerId) return;
    const released = event.type === "pointerup";
    if (!event.isPrimary || event.button > 0 || event.buttons & ~1 || (released && (event.button !== 0 || event.buttons))) return reset();
    const [x, y] = pointOf(event);
    const left = Math.min(start.x, x);
    const top = Math.min(start.y, y);
    const width = Math.abs(start.x - x);
    const height = Math.abs(start.y - y);
    const percent = value => value * 100 + "%";
    Object.assign(frame.style, { left: percent(left), top: percent(top), width: percent(width), height: percent(height) });
    frame.hidden = false;
    // Only the owning pointer's release commits a region. Normal capture loss follows it.
    if (!released) return;
    start = null;
    const firstX = Math.ceil(left * still.width);
    const firstY = Math.ceil(top * still.height);
    const region = [firstX, firstY, Math.floor((left + width) * still.width) - firstX, Math.floor((top + height) * still.height) - firstY];
    if (!(region[2] >= SMALLEST && region[3] >= SMALLEST)) return reset();
    mark(region);
  };
}
