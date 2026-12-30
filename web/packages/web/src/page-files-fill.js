// Puts what was read of the page's local files in the place of its names.
import { emptyImage } from "./page-image.js";

// Characters of images and fonts in one capture or recording.
const ROOM = 3e6;

// `assets` (a recording's): each image and font goes there once, and the copies keep its name.
export function fill(near, copies, assets = null) {
  const { id, marks, had } = near;
  if (!marks.size) return copies;
  // An `n` after a name for each time what holds it was written as an address.
  const files = new RegExp(`( src=")?(${id}-\\d{4,})(n*)("?)`, "g");
  const drawn = withSheets(near, copies, files);
  const chosen = choose(near, usesOf(near, drawn, files), assets);
  const place = (_, src = "", name, deep, end) => {
    const { address, natural } = marks.get(name);
    const data = chosen.get(address);
    const isSized = src && natural?.[0];
    if (!data) return src + (isSized ? emptyImage(natural) : encodedTimes(address, deep.length)) + end;
    // With other pixels than the page counted (it chose one for a sharp screen, or it was made lighter), its size is
    // said.
    const density = isSized && had.get(address).width / natural[0];
    const isOther = density && Math.abs(density - 1) > 0.01;
    return isOther ? ` srcset="${data} ${+density.toFixed(6)}x"` : src + data + end;
  };
  return drawn.map(html => html.replace(files, place));
}

function encodedTimes(address, times) {
  let text = address;
  for (let time = 0; time < times; time++) text = encodeURIComponent(text);
  return text;
}

// The copies with their stylesheets. A linked one takes the place of its link; an imported one is an address of its own,
// which keeps its order and its conditions.
function withSheets({ id, marks, had }, copies, files) {
  const names = new RegExp(`(")?(${id}-s\\d{4,})`, "g");
  const whole = new Map();
  const sheet = address => {
    if (!whole.has(address)) {
      whole.set(address, null); // one that imports itself
      const read = had.get(address);
      whole.set(address, read ? filled(read.text) : null);
    }
    return whole.get(address);
  };
  const filled = text =>
    text.replace(names, (_, imported, name) => {
      const { address } = marks.get(name);
      const css = sheet(address);
      if (!imported) return css === null ? `@import url("${address}");` : css.replace(/<\/(?=style)/gi, "<\\/");
      return '"' + (css === null ? address : "data:text/css;charset=utf-8," + encodeURIComponent(css).replace(files, "$&n"));
    });
  return copies.map(filled);
}

// By address: how many times it is drawn, how soon it is seen and the name it has.
function usesOf(near, drawn, files) {
  const uses = new Map();
  for (const html of drawn)
    for (const [, , name] of html.matchAll(files)) {
      const mark = near.marks.get(name);
      const use = uses.get(mark.address) || { times: 0, first: 1, name };
      use.times++;
      use.first = Math.min(use.first, near.order(mark) ?? 1);
      uses.set(mark.address, use);
    }
  return uses;
}

// What goes, while there is room: what is seen first and, of that, the smallest.
function choose({ had }, uses, assets) {
  const chosen = new Map();
  let room = ROOM;
  const read = [...uses]
    .filter(([address]) => had.get(address))
    .map(([address, use]) => ({ address, ...use, data: had.get(address).data }));
  read.sort((a, b) => a.first - b.first || a.data.length - b.data.length);
  for (const { address, times, name, data } of read) {
    const size = data.length * (assets ? 1 : times);
    if (size > room) continue;
    room -= size;
    chosen.set(address, assets ? name : data);
    if (assets) assets[name] = data;
  }
  return chosen;
}
