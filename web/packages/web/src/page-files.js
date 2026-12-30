// The files that a page has at a local address.
//
// What a page links to at a local address goes in its copy: the computer that draws it may be on another network, or
// draw it later. Each capture and each recording has one of these: `pair` puts a name in the copy in the place of
// each such address, `read` reads them, and `fill` puts what was read in the place of its name.
import { nearby } from "./local-address.js";
import { fill } from "./page-files-fill.js";
import { pair } from "./page-files-mark.js";
import { HEAVY, canLighten, dataOf, fileAt, lighter, widthOf } from "./page-image.js";
import { renamed, stylesAt } from "./page-styles.js";

// The most bytes that are read of an image on screen, to make it lighter.
const MAX_READ = 2e7;
// How many files are read at a time.
const READERS = 4;
// Browsers stop counting what a page asked for here.
const COUNTED = 250;

const SEEN = 0;
const OUT_OF_SIGHT = 1;

export function nearThings() {
  const near = new NearFiles();
  // What cannot be read stays out: whatever goes wrong with it, what was taken is sent.
  return {
    pair: copy => pair(near, copy),
    read: (...limits) => near.read(...limits).catch(() => {}),
    fill: (...copies) => fill(near, ...copies),
  };
}

class NearFiles {
  id = "wink-asset-" + [...crypto.getRandomValues(new Uint8Array(8))].map(byte => byte.toString(16).padStart(2, "0")).join("");
  // Name → what it stands for.
  marks = new Map();
  // By address: what was read, and where its image is and how wide it is seen.
  had = new Map();
  places = new Map();
  // Of an area, the images its styles paint.
  painted = null;

  #names = new Map();
  // What the page asked for, with its bytes.
  #asked = null;
  #from = 0;
  #to = Infinity;

  nameFor = (address, kind, natural = null) => {
    const key = [kind, natural, address].join(" ");
    if (!this.#names.has(key)) {
      const name = `${this.id}-${kind === "sheet" ? "s" : ""}${String(this.#names.size + 1).padStart(4, "0")}`;
      this.#names.set(key, name);
      this.marks.set(name, { address, kind, natural });
    }
    return this.#names.get(key);
  };

  // SEEN; OUT_OF_SIGHT, for an image; null, what the page itself never asked for or the area does not show.
  order({ address, kind }) {
    if (kind === "img") {
      const place = this.places.get(address);
      const isSeen = !place || (place.top < this.#to && place.bottom > this.#from);
      if (isSeen) return SEEN;
      return this.#asked?.get(address) > HEAVY ? null : OUT_OF_SIGHT;
    }
    const isUnseen = this.painted && kind === "style" && !this.painted.has(address);
    const isUnasked = this.#asked && !this.#asked.has(address);
    return kind === "sheet" || isUnseen || isUnasked ? null : SEEN;
  }

  // Reads them for `limit` milliseconds at most, those seen between `top` and `bottom` first.
  async read(limit, top = scrollY, bottom = top + innerHeight) {
    if (!this.marks.size) return;
    this.#from = top;
    this.#to = bottom;
    this.#asked = this.#countAsked();
    const stop = new AbortController();
    const { signal } = stop;
    const timer = setTimeout(() => stop.abort(), limit);
    const sheets = this.#readSheets(signal);
    await this.#readFiles(SEEN, signal);
    await sheets;
    // Those that the stylesheets name.
    await this.#readFiles(SEEN, signal);
    await this.#readFiles(OUT_OF_SIGHT, signal);
    clearTimeout(timer);
    stop.abort();
  }

  // Every address the page asked for, unless the browser stopped counting or the page cleared the list.
  #countAsked() {
    const entries = performance.getEntriesByType("resource");
    const counted = new Map(entries.map(({ name, encodedBodySize }) => [name.split("#")[0], encodedBodySize]));
    const hasSheets = [...this.marks.values()].every(({ kind, address }) => kind !== "sheet" || counted.has(address));
    return entries.length && entries.length < COUNTED && hasSheets ? counted : null;
  }

  // The addresses not read yet of the marks that `isWanted`, each once.
  #pending(isWanted) {
    const marks = [...this.marks.values()].filter(mark => isWanted(mark) && !this.had.has(mark.address));
    return [...new Set(marks.map(({ address }) => address))];
  }

  async #readFiles(order, signal) {
    const pending = this.#pending(mark => this.order(mark) === order);
    const readInTurn = async () => {
      while (pending.length && !signal.aborted) await this.#readFile(pending.shift(), order === SEEN, signal).catch(() => {});
    };
    await Promise.all(Array.from({ length: READERS }, readInTurn));
  }

  // Reads the stylesheets, and those that they import.
  async #readSheets(signal) {
    const isSheet = ({ kind }) => kind === "sheet";
    for (let pending = this.#pending(isSheet); pending.length; pending = this.#pending(isSheet))
      await Promise.all(pending.map(address => this.#readSheet(address, signal).catch(() => {})));
  }

  async #readSheet(address, signal) {
    this.had.set(address, null);
    const { text, base } = await stylesAt(address, signal);
    if (text !== null) this.had.set(address, { text: renamed(text, this.nameFor, base) });
  }

  // One image or font, as it goes: lighter when it is heavy.
  async #readFile(address, isSeen, signal) {
    this.had.set(address, null);
    const place = this.places.get(address);
    let made = {};
    try {
      made.blob = await fileAt(address, isSeen ? MAX_READ : HEAVY, signal);
      if (canLighten(made.blob)) {
        const light = await lighter(made.blob, made.blob.type, place?.wide ?? Infinity).catch(() => null);
        if (light?.blob?.size < made.blob.size) made = light;
      }
    } catch {
      // As it is on screen, if it is still the one there.
      const isThere = isSeen && place?.img.naturalWidth && nearby(place.img.currentSrc || place.img.src) === address;
      if (isThere) made = await lighter(place.img, "image/jpeg", place.wide).catch(() => ({}));
    }
    if (!made.blob) return;
    const data = await dataOf(made.blob);
    this.had.set(address, { data, width: made.width || (place?.chosen && (await widthOf(data))) });
  }
}
