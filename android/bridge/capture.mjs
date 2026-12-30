import { onScreen } from "@wink/api.js";
import { placeCapture } from "@wink/capture.js";
import { c } from "@wink/config.js";
import { canvas } from "@wink/dom.js";
import { recordingError } from "@wink/notice.js";
import { update } from "@wink/render.js";
import { keepPicture } from "@wink/thumbnail.js";
import { capturing, closePicker } from "@wink/zone.js";
import { android, readFrame } from "./native.mjs";

export { arrived, stillArriving } from "@wink/capture.js";

export const captureContext = () => ({ app: android.app, metadata: { ...onScreen } });
export const viewNow = () => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio });

function pixels(area, view) {
  if (!area) return { x: 0, y: 0, width: view.width, height: view.height };
  const x = Math.max(0, Math.floor(area.x));
  const y = Math.max(0, Math.floor(area.y));
  const width = Math.min(view.width, Math.ceil(area.x + area.width)) - x;
  const height = Math.min(view.height, Math.ceil(area.y + area.height)) - y;
  return { x, y, width, height };
}

// The native view and the strokes share the same viewport. A selected area is cut before it leaves the app.
export async function paintFrame(picture, area, view, video) {
  const source = await createImageBitmap(await readFrame(video));
  try {
    if (view.width !== innerWidth || view.height !== innerHeight) throw Error("Viewport changed");
    const zone = pixels(area, view);
    if (!video && area) view.zone = zone;
    const width = Math.round((zone.width * source.width) / view.width);
    const height = Math.round((zone.height * source.height) / view.height);
    if (!width || !height) throw Error("Empty area");
    if (picture.width !== width) picture.width = width;
    if (picture.height !== height) picture.height = height;
    const context = picture.getContext("2d");
    for (const image of [source, canvas]) {
      const x = image.width / view.width;
      const y = image.height / view.height;
      context.drawImage(image, zone.x * x, zone.y * y, zone.width * x, zone.height * y, 0, 0, width, height);
    }
  } finally {
    source.close();
  }
}

function thumbnail(picture) {
  const small = document.createElement("canvas");
  const scale = Math.min(1, 160 / Math.max(picture.width, picture.height));
  small.width = Math.max(1, Math.round(picture.width * scale));
  small.height = Math.max(1, Math.round(picture.height * scale));
  small.getContext("2d").drawImage(picture, 0, 0, small.width, small.height);
  return keepPicture(small.toDataURL("image/jpeg", 0.8));
}

let reading = false;
export async function captureArea(area) {
  if (reading || !capturing) return;
  const request = capturing;
  const channel = c.channel();
  const context = captureContext();
  const view = viewNow();
  const current = () => capturing === request && c.channel() === channel;
  reading = true;
  try {
    const picture = document.createElement("canvas");
    await paintFrame(picture, area, view, false);
    const blob = await new Promise(resolve => picture.toBlob(resolve, "image/png"));
    if (!blob) throw Error("Missing capture");
    if (!current()) return;
    closePicker();
    placeCapture({ kind: "capture", context, view, files: [["capture.png", blob]], thumb: thumbnail(picture) }, request.into);
  } catch {
    if (current()) {
      closePicker();
      update();
      recordingError();
    }
  } finally {
    reading = false;
  }
}
