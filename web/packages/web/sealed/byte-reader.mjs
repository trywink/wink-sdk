// Reads bytes in order, and refuses what is cut or left over.
import { equal } from "./bytes.mjs";
import { Malformed } from "./format.mjs";
import { ID_LENGTH, ZERO_ID, isID } from "./ids.mjs";

export class ByteReader {
  #bytes;
  offset = 0;

  constructor(bytes) {
    this.#bytes = bytes;
  }

  take(length) {
    const end = this.offset + length;
    if (end > this.#bytes.length) throw new Malformed(`truncated at ${this.offset}`);
    const taken = this.#bytes.subarray(this.offset, end);
    this.offset = end;
    return taken;
  }

  u8() {
    return this.take(1)[0];
  }

  u32() {
    return readU32(this.take(4));
  }

  u64() {
    const taken = this.take(8);
    const number = Number(new DataView(taken.buffer, taken.byteOffset, 8).getBigUint64(0));
    if (!Number.isSafeInteger(number)) throw new Malformed("unsafe integer");
    return number;
  }

  // Null when there is none.
  optionalID() {
    const taken = this.take(ID_LENGTH);
    if (equal(taken, ZERO_ID)) return null;
    const id = String.fromCharCode(...taken);
    if (!isID(id)) throw new Malformed(`bad id ${JSON.stringify(id)}`);
    return id;
  }

  id() {
    const id = this.optionalID();
    if (id === null) throw new Malformed("id missing");
    return id;
  }

  end() {
    const left = this.#bytes.length - this.offset;
    if (left !== 0) throw new Malformed(`${left} bytes left over`);
  }
}

export const readU32 = ([first, second, third, fourth]) => ((first << 24) >>> 0) + (second << 16) + (third << 8) + fourth;
