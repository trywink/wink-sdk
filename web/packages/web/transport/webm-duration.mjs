// How long a WebM lasts, from the time of its blocks (Matroska).
//
// When a live WebM has no Duration, a seek can report the *start* of
// the last block. Inspect the timestamps only after the browser has opened
// the file. The receiver still verifies the actual decoded tracks.
import { invalidMedia } from "./limits.mjs";

const EBML = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const INFO = { id: 0x1549a966, timestampScale: 0x2ad7b1, duration: 0x4489 };
const TRACKS = { id: 0x1654ae6b, entry: 0xae };
const TRACK = { number: 0xd7, type: 0x83, defaultDuration: 0x23e383, codecDelay: 0x56aa, codec: 0x86 };
const CLUSTER = { id: 0x1f43b675, timestamp: 0xe7, simpleBlock: 0xa3, blockGroup: 0xa0 };
const GROUP = { block: 0xa1, duration: 0x9b, discardPadding: 0x75a2 };
const VIDEO = 1;
const AUDIO = 2;
// The most fields read, so that no file takes the page's time.
const MOST_FIELDS = 200000;
// An Opus packet lasts at most 120 ms. In nanoseconds, as every time here.
const LONGEST_PACKET = 120_000_000;

// In seconds; undefined when it is not a WebM, has no blocks, or the browser already knows better.
export function liveWebMSeconds(bytes) {
  const isWebM = bytes.length >= 4 && new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) === EBML;
  return isWebM ? new LiveWebM(bytes).seconds() : undefined;
}

class LiveWebM {
  #bytes;
  #view;
  #fieldsLeft = MOST_FIELDS;
  #timestampScale = 1_000_000;
  #clusterTime = 0;
  #end = 0;
  #isIndexed = false;
  #tracks = new Map();

  constructor(bytes) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  seconds() {
    for (const field of this.#fields(0, this.#bytes.length)) this.#read(field);
    // Indexed Opus duration can include encoder delay and discard padding.
    // Keep the browser duration for indexed video, including mixed tracks.
    const hasVideo = [...this.#tracks.values()].some(({ type }) => type === VIDEO);
    if ((this.#isIndexed && hasVideo) || !(this.#end > 0)) return undefined;
    return this.#end / 1e9;
  }

  #read({ id, start, end }) {
    if (id === INFO.id) this.#readInfo(start, end);
    else if (id === TRACKS.id) this.#readTracks(start, end);
    else if (id === CLUSTER.timestamp) this.#clusterTime = this.#number(start, end);
    else if (id === CLUSTER.simpleBlock) this.#readBlock({ start, end });
    else if (id === CLUSTER.blockGroup) this.#readGroup(start, end);
  }

  // The bytes.

  // A number that says its own length, and where what follows it starts. An id keeps the bits that say it.
  #variableNumber(start, isID = false) {
    const length = Math.clz32(this.#bytes[start]) - 23;
    const next = start + length;
    if (length > (isID ? 4 : 8) || next > this.#bytes.length) throw invalidMedia();
    let value = this.#bytes[start] & (isID ? 255 : 255 >> length);
    for (let offset = start + 1; offset < next; offset++) value = value * 256 + this.#bytes[offset];
    return { value, next };
  }

  *#fields(from, limit) {
    for (let offset = from; offset < limit; ) {
      if (--this.#fieldsLeft < 0) throw invalidMedia();
      const { value: id, next } = this.#variableNumber(offset, true);
      const { value: size, next: start } = this.#variableNumber(next);
      // A streamed Segment or Cluster may use an unknown size. Walk their
      // contents in order, updating the clock at each Cluster timestamp.
      if (id === SEGMENT || id === CLUSTER.id) {
        offset = start;
        continue;
      }
      offset = start + size;
      if (offset > limit) throw invalidMedia();
      yield { id, start, end: offset };
    }
  }

  #number(start, end) {
    if (end - start > 8) throw invalidMedia();
    let number = 0;
    for (let offset = start; offset < end; offset++) number = number * 256 + this.#bytes[offset];
    if (!Number.isSafeInteger(number)) throw invalidMedia();
    return number;
  }

  // What it says of itself.

  #readInfo(from, limit) {
    for (const { id, start, end } of this.#fields(from, limit)) {
      if (id === INFO.duration) this.#isIndexed = true;
      if (id === INFO.timestampScale) this.#timestampScale = this.#number(start, end);
    }
  }

  #readTracks(from, limit) {
    for (const { id, start, end } of this.#fields(from, limit)) {
      if (id !== TRACKS.entry) continue;
      const track = this.#trackOf(start, end);
      this.#tracks.set(track.number, track);
    }
  }

  #trackOf(from, limit) {
    const track = { codecDelay: 0 };
    for (const { id, start, end } of this.#fields(from, limit)) {
      if (id === TRACK.number) track.number = this.#number(start, end);
      if (id === TRACK.type) track.type = this.#number(start, end);
      if (id === TRACK.defaultDuration) track.defaultDuration = this.#number(start, end);
      if (id === TRACK.codecDelay) track.codecDelay = this.#number(start, end);
      if (id === TRACK.codec) track.isOpus = String.fromCharCode(...this.#bytes.subarray(start, Math.min(end, start + 7))) === "A_OPUS";
    }
    return track;
  }

  // Its blocks.

  #readGroup(from, limit) {
    let block = null;
    let duration = 0;
    let padding = 0;
    for (const { id, start, end } of this.#fields(from, limit)) {
      if (id === GROUP.block) block = { start, end };
      if (id === GROUP.duration) duration = this.#number(start, end) * this.#timestampScale;
      if (id === GROUP.discardPadding) padding = this.#number(start, end);
    }
    if (block) this.#readBlock(block, duration, padding);
  }

  #readBlock({ start, end }, duration = 0, padding = 0) {
    const { value: number, next: offset } = this.#variableNumber(start);
    const track = this.#tracks.get(number);
    if (track?.type !== VIDEO && track?.type !== AUDIO) return;
    const isLaced = this.#bytes[offset + 2] & 6;
    if (offset + 3 >= end || isLaced) throw invalidMedia(); // laced blocks need a separate frame table
    const timestamp = (this.#clusterTime + this.#view.getInt16(offset)) * this.#timestampScale;
    if (track.type === VIDEO) {
      this.#end = Math.max(this.#end, timestamp + (duration || track.defaultDuration || this.#timestampScale));
      return;
    }
    if (!track.isOpus) throw invalidMedia();
    const length = packetLength(this.#bytes[offset + 3], this.#bytes[offset + 4]);
    if (!length || length > LONGEST_PACKET || padding > length) throw invalidMedia();
    // Packet timestamps round to ticks. Preserve real gaps but do not add a
    // one-tick rounding offset to the sample count of a continuous track.
    const isContinuous = Math.abs(timestamp - track.next) <= this.#timestampScale;
    track.next = (isContinuous ? track.next : timestamp) + length - padding;
    this.#end = Math.max(this.#end, track.next - track.codecDelay);
  }
}

// An Opus packet's first byte says how long its frames are and how many it has (RFC 6716, section 3.1). Use
// decoded samples, excluding codec delay and final padding exactly once.
function packetLength(first, second) {
  const count = [1, 2, 2, second & 63][first & 3];
  return frameMilliseconds(first >> 3) * count * 1_000_000;
}

function frameMilliseconds(configuration) {
  if (configuration >= 16) return [2.5, 5, 10, 20][configuration & 3];
  if (configuration >= 12) return [10, 20][configuration & 1];
  return [10, 20, 40, 60][configuration & 3];
}
