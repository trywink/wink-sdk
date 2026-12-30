// How long an MP4 lasts, from its own bytes (ISO/IEC 14496-12).
//
// Some browsers subtract AAC priming twice or report only the initial
// segment of a fragmented MP4. Use the movie's presentation timeline, never
// the raw mdhd duration (which can include encoder padding). In fragmented
// MediaRecorder output the initial movie can be empty, so include run ends.
import { invalidMedia } from "./limits.mjs";

const FTYP = 0x66747970;
// The most boxes and samples read, so that no file takes the page's time.
const MOST_PARTS = 200000;
// The flags of a track fragment's header and of its runs.
const HEADER = { baseOffset: 1, description: 2, sampleDuration: 8 };
const RUN = { dataOffset: 1, firstFlags: 4, sampleDuration: 256 };
// The fields that each sample of a run may have, of 4 bytes each.
const SAMPLE_FIELDS = [256, 512, 1024, 2048];

export const isMP4 = view => view.byteLength >= 8 && view.getUint32(4) === FTYP;

// In seconds; undefined when it is not an MP4 or does not say.
export function movieSeconds(bytes) {
  if (!isMP4(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))) return undefined;
  return new Movie(bytes).seconds() || undefined;
}

// Where what follows the two dates of a box starts: they are longer in its version 1.
const afterDates = data => (data.getUint8(0) ? 20 : 12);

function readTime(data, offset) {
  const version = data.getUint8(0);
  if (version > 1) throw invalidMedia();
  const time = version ? data.getBigUint64(offset) : data.getUint32(offset);
  const isUnknown = time === 0xffffffff || time === 0xffffffffffffffffn;
  if (isUnknown) return 0;
  if (!Number.isSafeInteger(Number(time))) throw invalidMedia();
  return Number(time);
}

class Movie {
  #bytes;
  #view;
  #partsLeft = MOST_PARTS;
  #timescale = 0;
  #duration = 0;
  // Where the last run ends, in seconds.
  #end = 0;
  // By track: its units in a second, and how long its samples last when nothing else says it.
  #trackScales = new Map();
  #sampleDurations = new Map();

  constructor(bytes) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  seconds() {
    for (const box of this.#boxes(0, this.#bytes.length)) {
      if (box.type === "moov") this.#readMovie(box);
      else if (box.type === "moof") this.#readFragment(box);
    }
    return Math.max(this.#timescale ? this.#duration / this.#timescale : 0, this.#end);
  }

  #spend(parts) {
    this.#partsLeft -= parts;
    if (this.#partsLeft < 0) throw invalidMedia();
  }

  *#boxes(start, end) {
    for (let offset = start; offset < end; ) {
      this.#spend(1);
      if (offset + 8 > end) throw invalidMedia();
      const size = this.#view.getUint32(offset);
      const isLarge = size === 1;
      const header = isLarge ? 16 : 8;
      if (offset + header > end) throw invalidMedia();
      const length = isLarge ? Number(this.#view.getBigUint64(offset + 8)) : size || end - offset;
      if (length < header || length > end - offset) throw invalidMedia();
      const body = offset + header;
      const next = offset + length;
      yield {
        type: String.fromCharCode(...this.#bytes.subarray(offset + 4, offset + 8)),
        data: new DataView(this.#bytes.buffer, this.#bytes.byteOffset + body, next - body),
        children: () => this.#boxes(body, next),
      };
      offset = next;
    }
  }

  #readMovie(movie) {
    for (const { type, data, children } of movie.children()) {
      if (type === "mvhd") {
        this.#timescale = data.getUint32(afterDates(data));
        this.#duration = Math.max(this.#duration, readTime(data, afterDates(data) + 4));
      } else if (type === "trak") this.#readTrack(children());
      else if (type === "mvex") {
        for (const child of children())
          if (child.type === "trex") this.#sampleDurations.set(child.data.getUint32(4), child.data.getUint32(12));
      }
    }
  }

  #readTrack(boxes) {
    let id;
    let timescale;
    for (const { type, data, children } of boxes) {
      if (type === "tkhd") {
        id = data.getUint32(afterDates(data));
        this.#duration = Math.max(this.#duration, readTime(data, afterDates(data) + 8));
      } else if (type === "mdia") {
        for (const child of children()) if (child.type === "mdhd") timescale = child.data.getUint32(afterDates(child.data));
      }
    }
    if (id && timescale) this.#trackScales.set(id, timescale);
  }

  #readFragment(fragment) {
    for (const { type, children } of fragment.children()) if (type === "traf") this.#readTrackFragment(children());
  }

  #readTrackFragment(boxes) {
    let id;
    let sampleDuration;
    let end;
    for (const { type, data } of boxes) {
      if (type === "tfdt") end = readTime(data, 4);
      else if (type === "tfhd") {
        id = data.getUint32(4);
        sampleDuration = fragmentSampleDuration(data) ?? this.#sampleDurations.get(id);
      } else if (type === "trun" && end != null && this.#trackScales.has(id)) {
        const duration = this.#runDuration(data, sampleDuration);
        if (duration == null) continue;
        end += duration;
        this.#end = Math.max(this.#end, end / this.#trackScales.get(id));
      }
    }
  }

  // Undefined when nothing says how long its samples last.
  #runDuration(data, sampleDuration) {
    const flags = flagsOf(data);
    const count = data.getUint32(4);
    const start = 8 + (flags & RUN.dataOffset ? 4 : 0) + (flags & RUN.firstFlags ? 4 : 0);
    const stride = 4 * SAMPLE_FIELDS.filter(field => flags & field).length;
    if (start + count * stride > data.byteLength) throw invalidMedia();
    this.#spend(count);
    if (!(flags & RUN.sampleDuration)) return sampleDuration ? count * sampleDuration : undefined;
    let duration = 0;
    for (let index = 0; index < count; index++) duration += data.getUint32(start + index * stride);
    return duration;
  }
}

const flagsOf = data => data.getUint32(0) & 0xffffff;

function fragmentSampleDuration(data) {
  const flags = flagsOf(data);
  if (!(flags & HEADER.sampleDuration)) return undefined;
  return data.getUint32(8 + (flags & HEADER.baseOffset ? 8 : 0) + (flags & HEADER.description ? 4 : 0));
}
