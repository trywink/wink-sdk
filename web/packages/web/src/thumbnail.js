// The pictures of the Inbox: a capture drawn small, with its strokes.
import { strokes } from "./draw.js";
import { render } from "./render.js";
import { store } from "./store.js";

// Kept with the files, under a name of its own: that name is what a task carries, so the list stays small, and with
// it the strokes, for a page that forbids the picture.
export const PICTURED = "pic:";
export const pictures = new Map();
let pending = 0;

export const pictureName = thumb => (typeof thumb === "string" && thumb.startsWith(PICTURED) ? thumb.split(" ")[0] : null);

export function strokesOf(thumb) {
  const name = pictureName(thumb);
  return name ? thumb.slice(name.length + 1) : thumb || "";
}

// Keeps a picture and gives the thumbnail that a task carries: its name and the strokes.
export function keepPicture(data) {
  const strokes = strokesThumb();
  if (!data) return strokes;
  const name = PICTURED + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  pictures.set(name, data);
  store.put(name, data);
  show(data).catch(() => {
    pictures.set(name, null);
    render();
  });
  return strokes ? name + " " + strokes : name;
}

// Null while it is being read, and when it is not here.
export function pictureOf(thumb) {
  const name = pictureName(thumb);
  if (!name) return null;
  if (!pictures.has(name)) readPicture(name);
  return pictures.get(name);
}

async function readPicture(name) {
  pictures.set(name, null);
  pending++;
  try {
    const data = await store.get(name);
    if (typeof data === "string" && data.startsWith("data:image/jpeg;base64,")) {
      await show(data);
      pictures.set(name, data);
    }
  } catch {
    // The strokes stand for it.
  }
  pending--;
  if (!pending) render();
}

// It fails where the page forbids it.
function show(data) {
  const image = new Image();
  image.src = data;
  return image.decode();
}

// The strokes, kept in proportion, under two lines that stand for the page.
const BOX = { x: 8, y: 27, width: 40, height: 21 };
const MOST_STROKES = 12;
const MOST_POINTS = 24;

function strokesThumb() {
  const points = strokes.flat();
  if (!points.length) return null;
  const left = lowest(points, 0);
  const top = lowest(points, 1);
  const width = -lowest(points, 0, -1) - left;
  const height = -lowest(points, 1, -1) - top;
  const scale = Math.min(BOX.width / Math.max(1, width), BOX.height / Math.max(1, height));
  const originX = BOX.x + (BOX.width - width * scale) / 2;
  const originY = BOX.y + (BOX.height - height * scale) / 2;
  const written = ([x, y]) => (originX + (x - left) * scale).toFixed(1) + " " + (originY + (y - top) * scale).toFixed(1);
  const pathOf = stroke => fewer(stroke).map((point, index) => (index ? "L" : "M") + written(point));
  return strokes
    .slice(0, MOST_STROKES)
    .map(stroke => pathOf(stroke).join(" "))
    .join(" ");
}

const lowest = (points, axis, sign = 1) => points.reduce((least, point) => Math.min(least, sign * point[axis]), Infinity);

function fewer(stroke) {
  const step = Math.max(1, Math.ceil(stroke.length / MOST_POINTS));
  return stroke.filter((_, index) => index % step === 0 || index === stroke.length - 1);
}
