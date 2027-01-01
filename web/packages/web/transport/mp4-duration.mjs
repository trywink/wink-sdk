// How long an MP4 lasts, from its own bytes (ISO/IEC 14496-12).
//
// Some browsers subtract AAC priming twice or report only the initial
// segment of a fragmented MP4. Use the movie's presentation timeline, never
// the raw mdhd duration (which can include encoder padding). In fragmented
// MediaRecorder output the initial movie can be empty, so include run ends.
import { invalidMedia } from "./limits.mjs";

const FREE = 0x66726565;
const SKIP = 0x736b6970;
const FTYP = 0x66747970;
// The most boxes and samples read, so that no file takes the page's time.
const MOST_PARTS = 200000;
// The flags of a track fragment's header and of its runs.
const HEADER = { baseOffset: 1, description: 2, sampleDuration: 8, sampleSize: 16, sampleFlags: 32 };
const RUN = { dataOffset: 1, firstFlags: 4, sampleDuration: 256, compositionOffset: 2048 };
// The fields that each sample of a run may have, of 4 bytes each.
const SAMPLE_FIELDS = [256, 512, 1024, 2048];

export function mayBeMP4(header) {
  if (header.byteLength < 8) return false;
  const type = header.getUint32(4);
  return type === FTYP || type === FREE || type === SKIP;
}

export function isMP4(view) {
  let offset = 0;
  for (let i = 0; i < MOST_PARTS && offset + 8 <= view.byteLength; i++) {
    const type = view.getUint32(offset + 4);
    if (type === FTYP) return true;
    if (type !== FREE && type !== SKIP) return false;
    let size = view.getUint32(offset);
    if (size === 1) {
      if (offset + 16 > view.byteLength) return false;
      size = Number(view.getBigUint64(offset + 8));
      if (size < 16) return false;
    }
    if (size < 8 || size > view.byteLength - offset) return false;
    offset += size;
  }
  return false;
}

// In seconds; undefined when it is not an MP4 or does not say.
export function movieSeconds(bytes, reading) {
  if (!isMP4(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))) return undefined;
  return new Movie(bytes).seconds(reading) || undefined;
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
  #tracks = 0;
  #rawEnd = 0;
  // By track: its units in a second, and how long its samples last when nothing else says it.
  #trackScales = new Map();
  #edits = new Map();
  #initialTables = new Map();
  #decodeEnds = new Map();
  #sampleDurations = new Map();

  constructor(bytes) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  seconds(reading) {
    for (const box of this.#boxes(0, this.#bytes.length)) {
      if (box.type === "moov") this.#readMovie(box);
      else if (box.type === "moof") this.#readFragment(box);
    }
    const seconds = Math.max(this.#timescale ? this.#duration / this.#timescale : 0, this.#end);
    if (!reading) return seconds;
    // Ignore a raw fragment end only when the edit explains the entire difference.
    if (reading.mediaType === "video" && this.#tracks === 1 && this.#timescale && this.#rawEnd) {
      const [id] = this.#trackScales.keys();
      const scale = this.#trackScales.get(id);
      const edit = this.#edits.get(id);
      if (
        edit &&
        this.#rawEnd / scale === reading.seconds &&
        edit.duration / this.#timescale === seconds &&
        (this.#rawEnd - edit.start) / scale + edit.delay / this.#timescale === seconds
      )
        return seconds;
    }
    return Math.max(reading.seconds, seconds);
  }

  #spend(parts) {
    this.#partsLeft -= parts;
    if (this.#partsLeft < 0) throw invalidMedia();
  }

  *#boxes(start, end) {
    for (let offset = start; offset < end; ) {
      this.#spend(1);
      if (offset + 8 > end) throw { ...invalidMedia(), truncatedBox: true };
      const size = this.#view.getUint32(offset);
      const isLarge = size === 1;
      const header = isLarge ? 16 : 8;
      if (offset + header > end) throw { ...invalidMedia(), truncatedBox: true };
      const length = isLarge ? Number(this.#view.getBigUint64(offset + 8)) : size || end - offset;
      if (length < header || length > end - offset) throw { ...invalidMedia(), truncatedBox: true };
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
    this.#tracks++;
    let id;
    let timescale;
    let mediaInfo;
    let edit;
    for (const { type, data, children } of boxes) {
      if (type === "tkhd") {
        id = data.getUint32(afterDates(data));
        this.#duration = Math.max(this.#duration, readTime(data, afterDates(data) + 8));
      } else if (type === "edts") {
        for (const child of children()) {
          if (child.type === "elst") edit = this.#trackEdit(child.data);
        }
      } else if (type === "mdia") {
        for (const child of children()) {
          if (child.type === "mdhd") timescale = child.data.getUint32(afterDates(child.data));
          else if (child.type === "minf") mediaInfo = child;
        }
      }
    }
    if (id && timescale) {
      if (edit) this.#edits.set(id, edit);
      this.#trackScales.set(id, timescale);
      if (mediaInfo) this.#initialTables.set(id, mediaInfo);
    }
  }

  #trackEdit(data) {
    if (data.byteLength < 8) return;
    const count = data.getUint32(4);
    const version = data.getUint8(0);
    const width = version ? 8 : 4;
    const stride = 2 * width + 4;
    if (version > 1 || (count !== 1 && count !== 2) || data.byteLength !== 8 + count * stride) return;
    const mediaTime = offset => (version ? Number(data.getBigInt64(offset + width)) : data.getInt32(offset + width));
    const segmentTime = offset => (version ? Number(data.getBigUint64(offset)) : data.getUint32(offset));
    const normalRate = offset => data.getInt32(offset + 2 * width) === 65536;
    if (count === 2 && (mediaTime(8) !== -1 || !normalRate(8))) return;
    const delay = count === 2 ? segmentTime(8) : 0;
    const offset = 8 + (count - 1) * stride;
    if (!normalRate(offset)) return;
    const start = mediaTime(offset);
    const duration = delay + segmentTime(offset);
    if (Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(duration)) return { start, duration, delay };
  }

  #initialDecodeEnd(id) {
    const info = this.#initialTables.get(id);
    if (!info) return 0;
    for (const table of info.children()) {
      if (table.type !== "stbl") continue;
      for (const { type, data } of table.children()) {
        if (type !== "stts") continue;
        if (data.byteLength < 8) throw invalidMedia();
        const entries = data.getUint32(4);
        this.#spend(entries);
        if (8 + entries * 8 > data.byteLength) throw invalidMedia();
        let ticks = 0;
        for (let i = 0; i < entries; i++) {
          ticks += data.getUint32(8 + i * 8) * data.getUint32(12 + i * 8);
          if (!Number.isSafeInteger(ticks)) throw invalidMedia();
        }
        return ticks;
      }
    }
    return 0;
  }

  #readFragment(fragment) {
    for (const { type, children } of fragment.children()) if (type === "traf") this.#readTrackFragment(children());
  }

  #readTrackFragment(boxes) {
    let id;
    let sampleDuration;
    let end;
    for (const { type, data } of boxes) {
      if (type === "tfdt") {
        if (data.byteLength < 8 || (data.getUint8(0) === 1 && data.byteLength < 12)) throw { ...invalidMedia(), truncatedBox: true };
        end = readTime(data, 4);
      } else if (type === "tfhd") {
        const duration = fragmentSampleDuration(data);
        id = data.getUint32(4);
        sampleDuration = duration ?? this.#sampleDurations.get(id);
      } else if (type === "trun" && this.#trackScales.has(id)) {
        end ??= this.#decodeEnds.get(id) ?? this.#initialDecodeEnd(id);
        end = this.#readRun(data, sampleDuration, end, id);
        if (end == null) return;
        this.#decodeEnds.set(id, end);
      }
    }
  }

  #readRun(data, sampleDuration, decodeTime, id) {
    if (data.byteLength < 8) throw { ...invalidMedia(), truncatedBox: true };
    const flags = flagsOf(data);
    const count = data.getUint32(4);
    const start = 8 + (flags & RUN.dataOffset ? 4 : 0) + (flags & RUN.firstFlags ? 4 : 0);
    const stride = 4 * SAMPLE_FIELDS.filter(field => flags & field).length;
    if (start + count * stride > data.byteLength) throw { ...invalidMedia(), truncatedBox: true };
    this.#spend(count);
    if (count === 0) return decodeTime;
    if (!(flags & RUN.sampleDuration) && !sampleDuration) return undefined;
    const signed = data.getUint8(0) === 1;
    let presentationEnd = 0;
    for (let index = 0; index < count; index++) {
      const row = start + index * stride;
      decodeTime += flags & RUN.sampleDuration ? data.getUint32(row) : sampleDuration;
      let offset = 0;
      if (flags & RUN.compositionOffset) {
        const field = row + stride - 4;
        offset = signed ? data.getInt32(field) : data.getUint32(field);
      }
      presentationEnd = Math.max(presentationEnd, decodeTime + offset);
    }
    // Only presentation time moves. The next run still starts at the raw decode end.
    const edit = this.#timescale && this.#edits.get(id);
    this.#rawEnd = Math.max(this.#rawEnd, presentationEnd);
    const seconds = (presentationEnd - (edit?.start ?? 0)) / this.#trackScales.get(id);
    const delay = edit ? edit.delay / this.#timescale : 0;
    this.#end = Math.max(this.#end, seconds + delay, edit ? edit.duration / this.#timescale : 0);
    return decodeTime;
  }
}

const flagsOf = data => data.getUint32(0) & 0xffffff;

function fragmentSampleDuration(data) {
  if (data.byteLength < 8) throw { ...invalidMedia(), truncatedBox: true };
  const flags = flagsOf(data);
  const offset = 8 + (flags & HEADER.baseOffset ? 8 : 0) + (flags & HEADER.description ? 4 : 0);
  const end = offset + (flags & HEADER.sampleDuration ? 4 : 0) + (flags & HEADER.sampleSize ? 4 : 0) + (flags & HEADER.sampleFlags ? 4 : 0);
  if (data.byteLength < end) throw { ...invalidMedia(), truncatedBox: true };
  return flags & HEADER.sampleDuration ? data.getUint32(offset) : undefined;
}
