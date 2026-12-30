// Bytes: made, joined, compared and written as text.
import { equalBytes } from "@noble/curves/utils.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

export const hex = bytesToHex;
export const unhex = hexToBytes;
export const equal = equalBytes;

const encoder = new TextEncoder();

export const ascii = text => encoder.encode(text);
export const random = length => crypto.getRandomValues(new Uint8Array(length));

export function fixed(bytes, length) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== length) throw new Error("wrong byte length");
  return bytes;
}

export function concat(...parts) {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

// Whole numbers, the highest byte first.
export const u8 = number => Uint8Array.of(number);
export const u16 = number => Uint8Array.of(number >>> 8, number & 0xff);
export const u32 = number => Uint8Array.of(number >>> 24, (number >>> 16) & 0xff, (number >>> 8) & 0xff, number & 0xff);
export function u64(number) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(number));
  return bytes;
}
