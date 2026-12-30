// One PNG contains only the chosen part of the rendered frame and the ink over it.
import { attach, composing, editing } from "../../web/packages/web/src/card.js";
import { captureContext } from "../../web/packages/web/src/capture.js";
import { c } from "../../web/packages/web/src/config.js";
import { canvas, text } from "../../web/packages/web/src/dom.js";
import { recordingError } from "../../web/packages/web/src/notice.js";
import { cardVoice } from "../../web/packages/web/src/panels.js";
import { cancelScreenRequest } from "../../web/packages/web/src/record.js";
import { update } from "../../web/packages/web/src/render.js";
import { keepPicture } from "../../web/packages/web/src/thumbnail.js";
import { stopVoice } from "../../web/packages/web/src/voice.js";
import { capturing, closePicker } from "../../web/packages/web/src/zone.js";

export function captureArea(area) {
  const { into } = capturing;
  closePicker();
  cancelScreenRequest();
  if (composing && cardVoice()) return stopVoice(true, true);
  const edit = composing && editing ? { item: editing, words: text.value } : null;
  try {
    const source = document.getElementById("unreal-canvas");
    const { image, view } = raster(source, area);
    const bytes = decode(image.toDataURL("image/png").split(",")[1]);
    const file = new Blob([bytes], { type: "image/png" });
    const context = captureContext();
    const thumb = keepPicture(thumbnail(image));
    const attachment = { kind: "capture", files: [["capture.png", file]], view, context, thumb };
    attach(attachment, { thread: into, edit, channel: into?.ch ?? editing?.ch ?? c.channel() });
  } catch {
    update();
    recordingError();
  }
}

function decode(data) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function raster(source, area) {
  const box = source.getBoundingClientRect();
  const { width, height } = source;
  if (!source.dataset.frame || !width || !height || !box.width || !box.height) throw Error("No frame");
  const scaleX = width / box.width;
  const scaleY = height / box.height;
  const left = area ? Math.max(0, Math.ceil((area.x - box.left) * scaleX)) : 0;
  const top = area ? Math.max(0, Math.ceil((area.y - box.top) * scaleY)) : 0;
  const right = area ? Math.min(width, Math.floor((area.x + area.width - box.left) * scaleX)) : width;
  const bottom = area ? Math.min(height, Math.floor((area.y + area.height - box.top) * scaleY)) : height;
  if (right <= left || bottom <= top) throw Error("Outside the frame");
  const image = document.createElement("canvas");
  image.width = right - left;
  image.height = bottom - top;
  const paint = image.getContext("2d");
  paint.drawImage(source, -left, -top);
  paint.drawImage(canvas, -left - box.left * scaleX, -top - box.top * scaleY, innerWidth * scaleX, innerHeight * scaleY);
  const view = { width, height, scale: 1 };
  if (area) view.zone = { x: left, y: top, width: image.width, height: image.height };
  return { image, view };
}

function thumbnail(image) {
  const thumb = document.createElement("canvas");
  thumb.width = thumb.height = 112;
  const side = Math.min(image.width, image.height);
  thumb.getContext("2d").drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 112, 112);
  return thumb.toDataURL("image/jpeg", 0.8);
}
