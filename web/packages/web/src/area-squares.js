// The black and white squares that are drawn over an area to find it in a picture: how they are drawn, and where they are
// seen to turn round.
import { usable } from "./dock-layout.js";

// Four squares each way whatever the area's size, so that nothing else has their pattern by chance: over a small
// area they show round it too, inside what is seen of the page.
const COLUMNS = 4;
const ROWS = 4;
const SMALLEST = 96;

// The tones of a pixel.
const BLACK = 1;
const WHITE = 2;

// Where they are drawn.
export function boxOver(area) {
  const seen = window.visualViewport;
  const room = usable();
  const [x, width] = spread(
    area.x,
    area.width,
    seen?.offsetLeft ?? 0,
    Math.min(room.width, seen ? seen.offsetLeft + seen.width : room.width),
  );
  const [y, height] = spread(
    area.y,
    area.height,
    seen?.offsetTop ?? 0,
    Math.min(room.height, seen ? seen.offsetTop + seen.height : room.height),
  );
  return { x, y, width, height };
}

function spread(start, size, from, to) {
  const wide = Math.min(SMALLEST, to - from);
  const isOutside = start < from || start + size > to;
  if (size >= wide || isOutside) return [start, size];
  return [Math.max(from, Math.min(to - wide, Math.round(start - (wide - size) / 2))), wide];
}

// Which are white, by chance, and never nearly all of one tone.
export function someWhite() {
  let white;
  let count;
  do {
    white = [...crypto.getRandomValues(new Uint8Array(COLUMNS * ROWS))].map(number => number & 1);
    count = white.filter(Boolean).length;
  } while (count < white.length / 3 || count > (white.length * 2) / 3);
  return white;
}

export function squaresOf(white) {
  const squares = document.createElement("div");
  const grid = `display:grid;grid-template:repeat(${ROWS},1fr)/repeat(${COLUMNS},1fr)`;
  squares.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;${grid}`;
  for (const isWhite of white) squares.appendChild(document.createElement("i")).style.background = isWhite ? "#fff" : "#000";
  return squares;
}

// Each pixel: BLACK, WHITE, or 0 for anything else.
export function tonesOf(context, x, y, width, height) {
  const { data } = context.getImageData(x, y, width, height);
  const tones = new Uint8Array(width * height);
  for (let index = 0, offset = 0; index < tones.length; index++, offset += 4) {
    const red = data[offset];
    const green = data[offset + 1];
    const blue = data[offset + 2];
    if (red < 64 && green < 64 && blue < 64) tones[index] = BLACK;
    else if (red > 191 && green > 191 && blue > 191) tones[index] = WHITE;
  }
  return tones;
}

// How much of each square is as it was drawn, or turned round. `isTone` says whether a pixel has a tone.
export function shareOfEach(white, width, height, isTurned, isTone) {
  const right = new Array(white.length).fill(0);
  const all = new Array(white.length).fill(0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const square = Math.floor((y * ROWS) / height) * COLUMNS + Math.floor((x * COLUMNS) / width);
      all[square]++;
      if (isTone(x, y, white[square] !== Number(isTurned) ? WHITE : BLACK)) right[square]++;
    }
  return right.map((count, square) => count / all[square]);
}

// The run of rows (or columns) at least half as full as the fullest: what changes elsewhere does not widen it. Where
// two squares meet, a line or two is neither black nor white.
function runOf(counts, parts) {
  const half = Math.max(...counts) / 2;
  const first = counts.findIndex(count => count > half);
  const last = counts.findLastIndex(count => count > half);
  if (first < 0) return null;
  const gaps = counts.slice(first, last + 1).filter(count => count <= half).length;
  return gaps <= 2 * (parts - 1) ? { start: first, size: last - first + 1 } : null;
}

// What turned round between two pictures, in stretches: the squares are blocks, and text that scrolls beside the page is
// thin lines.
function eachStretch({ before, now, width }, from, to, each) {
  for (let y = from; y < to; y++)
    for (let x = 0, length = 0, index = y * width; x <= width; x++, index++) {
      if (x < width && before[index] + now[index] === BLACK + WHITE && before[index] && now[index]) length++;
      else {
        if (length >= 6) each(y, x - length, x);
        length = 0;
      }
    }
}

// Where the squares turned round from one picture to the next, as { x, y, width, height }, or null. `sought`: how they
// were drawn, and the size of the picture they are looked for in.
export function turnedPlace(sought, before, now, isTurned) {
  const { box, white, width, height, scale } = sought;
  const pictures = { before, now, width };
  const down = new Array(height).fill(0);
  eachStretch(pictures, 0, height, (y, from, to) => {
    down[y] += to - from;
  });
  const rows = runOf(down, ROWS);
  if (!rows) return null;
  // The columns, only in those rows: what moves above or below them does not count.
  const across = new Array(width).fill(0);
  eachStretch(pictures, rows.start, rows.start + rows.size, (_y, from, to) => {
    for (let x = from; x < to; x++) across[x]++;
  });
  const columns = runOf(across, COLUMNS);
  if (!columns || columns.size < Math.max(8, 3 * COLUMNS) || rows.size < Math.max(8, 3 * ROWS)) return null;
  if (!hasShapeOf(box, columns.size, rows.size, scale)) return null;
  const shares = shareOfEach(white, columns.size, rows.size, isTurned, (x, y, tone) => {
    const index = (rows.start + y) * width + columns.start + x;
    return now[index] === tone && before[index] === BLACK + WHITE - tone;
  });
  // The pointer may be over one of them.
  const isWhole = shares.every(share => share > 0.5) && shares.reduce((sum, share) => sum + share) >= 0.9 * shares.length;
  return isWhole ? { x: columns.start, y: rows.start, width: columns.size, height: rows.size } : null;
}

// The shape of what was drawn, told by its longer side. Where the page is does not matter: it may be enlarged with two
// fingers, or its window partly off the screen.
function hasShapeOf(box, width, height, pictureScale) {
  const isWide = box.width > box.height;
  const scale = isWide ? width / box.width : height / box.height;
  const difference = isWide ? height - box.height * scale : width - box.width * scale;
  return scale >= 0.25 * pictureScale && Math.abs(difference) <= 3 + 0.01 * Math.min(width, height);
}

// The area within what was drawn; worked out, it is a pixel shorter at each end, never longer.
export function areaWithin(place, box, area, { x: timesX, y: timesY }) {
  const [x, width] = within(place.x, place.width, area.x - box.x, area.width, box.width, timesX);
  const [y, height] = within(place.y, place.height, area.y - box.y, area.height, box.height, timesY);
  return [x, y, width, height];
}

function within(from, length, start, size, whole, times) {
  const scale = length / whole;
  const spare = size < whole ? 1 : 0;
  const first = Math.ceil((from + start * scale + spare) * times);
  return [first, Math.floor((from + (start + size) * scale - spare) * times) - first];
}
