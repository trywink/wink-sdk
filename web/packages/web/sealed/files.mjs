// A file sealed in chunks, each with a nonce of its place and of whether it is the last (docs/SEALED-FORMAT.md).
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, equal, random, u32, u8 } from "./bytes.mjs";
import { SIZES } from "./keys.mjs";
import { aesOpen, aesSeal } from "./web-crypto.mjs";

const CHUNK = 1 << 20;

export const nonce = (index, isLast) => concat(new Uint8Array(7), u32(index), u8(Number(isLast)));

export const sealFile = plaintext => encryptFile(plaintext, random(32));

export async function encryptFile(plaintext, key) {
  const ciphertext = await transform(plaintext, key, { size: CHUNK, apply: aesSeal });
  return { key, ciphertext, hash: sha256(ciphertext) };
}

export async function openFile({ ciphertext, key, hash }) {
  const input = ciphertext.slice();
  if (!equal(sha256(input), hash)) throw new Error("wrong digest");
  return transform(input, key, { size: CHUNK + SIZES.tag, apply: openChunk });
}

// Only an empty file has an empty chunk, its first.
function openChunk(key, chunkNonce, additionalData, data, index) {
  const shortest = SIZES.tag + (index ? 1 : 0);
  if (data.length < shortest) throw new Error("truncated chunk");
  return aesOpen(key, chunkNonce, additionalData, data);
}

async function transform(input, key, { size, apply }) {
  const count = Math.max(1, Math.ceil(input.length / size));
  const parts = [];
  for (let index = 0; index < count; index++) {
    const data = input.subarray(index * size, (index + 1) * size);
    parts.push(await apply(key, nonce(index, index === count - 1), new Uint8Array(), data, index));
  }
  return concat(...parts);
}
