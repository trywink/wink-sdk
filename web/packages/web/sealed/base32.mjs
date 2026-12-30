// Base32 (RFC 4648), in upper case and with no padding.
import { Malformed } from "./format.mjs";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes) {
  let bits = 0;
  let value = 0;
  let text = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits > 0 ? text + ALPHABET[(value << (5 - bits)) & 31] : text;
}

// Strict: upper case only, no padding, and the unused low bits of the last character zero.
export function unbase32(text) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const character of text) {
    const digit = ALPHABET.indexOf(character);
    if (digit < 0) throw new Malformed("base32");
    value = ((value << 5) | digit) & 0xffff;
    bits += 5;
    if (bits < 8) continue;
    bytes.push((value >>> (bits - 8)) & 0xff);
    bits -= 8;
  }
  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) throw new Malformed("base32: unused bits not zero");
  return Uint8Array.from(bytes);
}
