// The picture of a task: what it carries, drawn small.
import { icon, svg } from "./icons.js";
import { esc } from "./text.js";
import { pictureOf, strokesOf } from "./thumbnail.js";

const HEAD_LEVELS = [0.4, 1, 0.6, 0.8];
const LEVELS = [8, 16, 24, 12, 20, 28, 14, 22, 10, 6];

const line = (y, width) => `<rect x="8" y="${y}" width="${width}" height="6" rx="3" style="fill:var(--wk-skeleton)"/>`;

const imageHTML = picture => `<img src="${esc(picture)}" alt="" decoding="sync">`;

// Two lines stand for a capture whose picture is not here, with the strokes over them.
function drawnOver({ thumb }, width) {
  const strokes = strokesOf(thumb);
  const look = `style="fill:none;stroke:var(--wk-accent)" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;
  return line(10, 40) + line(22, 28) + (strokes ? `<path d="${esc(strokes)}" ${look}/>` : "");
}

// The card's, of 36 (as iOS): a capture's picture, ▶ for a recording, levels for a voice note.
export function headThumb(item) {
  if (item.media === "video") return icon("play", 14);
  const picture = pictureOf(item.thumb);
  if (picture) return imageHTML(picture);
  if (item.media === "voice") return svg(36, HEAD_LEVELS.map(headLevel).join(""), "0 0 36 36");
  return svg(36, drawnOver(item, 3), "0 0 56 56");
}

function headLevel(level, index) {
  const height = 4 + 12 * level;
  return `<rect x="${12 + index * 4}" y="${18 - height / 2}" width="2" height="${height}" rx="1" style="fill:var(--wk-accent)"/>`;
}

// A row's, of 56; for a text, three lines.
export const thumbOf = item => `<span class="thumb">${thumbInside(item)}</span>`;

function thumbInside(item) {
  if (item.media === "video") return icon("play", 20);
  if (item.media === "voice") return svg(56, LEVELS.map(rowLevel).join(""), "0 0 56 56");
  if (item.media === "capture") {
    const picture = pictureOf(item.thumb);
    return picture ? imageHTML(picture) : svg(56, drawnOver(item, 2.5), "0 0 56 56");
  }
  return svg(56, line(14, 40) + line(25, 32) + line(36, 22), "0 0 56 56");
}

function rowLevel(height, index) {
  const x = 10 + index * 4;
  const look = 'style="stroke:var(--wk-accent)" stroke-width="2" stroke-linecap="round"';
  return `<line x1="${x}" y1="${28 - height / 2}" x2="${x}" y2="${28 + height / 2}" ${look}/>`;
}
