// Suite 1 (docs/SEALED-FORMAT.md#suite-1): an identity that signs and receives, and what is wrapped for one (HPKE).
import { expand, extract } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ascii, concat, fixed, u16, u8 } from "./bytes.mjs";
import { SIZES, isLowOrder, kid, receivingKeyProblem, signingKeyProblem } from "./keys.mjs";
import { mlDSAKey, signedMessage } from "./signature.mjs";
import { aesOpen, aesSeal, bytesOf, isNative, subtle } from "./web-crypto.mjs";
import { encapsulate, receivingKey } from "./x-wing.mjs";

export const backend = isNative ? "native" : "noble";

// HPKE's KEM, KDF and AEAD.
const SUITE_ID = concat(ascii("HPKE"), u16(0x647a), u16(0x0001), u16(0x0002));
const VERSION = ascii("HPKE-v1");
const EMPTY = new Uint8Array(0);
// Where the X25519 half of a ciphertext starts.
const X25519_CIPHERTEXT_AT = 1088;

// From the seeds of its post-quantum halves and the browser's Ed25519 key, which it cannot take out.
export async function identity(mlDSASeed, edPrivate, edPublic, receivingSeed) {
  fixed(mlDSASeed, 32);
  fixed(receivingSeed, 32);
  if (edPrivate.extractable || edPrivate.algorithm.name !== "Ed25519") throw new Error("unsafe key");
  const mlDSA = await mlDSAKey(mlDSASeed);
  const publicKey = concat(mlDSA.publicKey, fixed(edPublic, 32));
  if (signingKeyProblem(publicKey)) throw new Error("bad_key");
  const receiving = await receivingKey(receivingSeed);
  return {
    publicKey,
    kid: kid(publicKey),
    receivingPublicKey: receiving.publicKey,
    async sign(label, data) {
      const message = signedMessage(label, data);
      const mlDSASignature = await mlDSA.sign(message);
      return concat(mlDSASignature, bytesOf(await subtle().sign("Ed25519", edPrivate, message)));
    },
    async unwrap(ciphertext, info, additionalData, wrapped) {
      if (isLowOrder(fixed(ciphertext, SIZES.enc).subarray(X25519_CIPHERTEXT_AT))) throw new Error("low order");
      const { key, nonce } = keySchedule(await receiving.decapsulate(ciphertext), info);
      return aesOpen(key, nonce, additionalData, wrapped);
    },
  };
}

// What only the owner of a receiving key can unwrap: the ciphertext, then the sealed bytes.
export async function wrap(publicKey, info, additionalData, plaintext) {
  if (receivingKeyProblem(publicKey)) throw new Error("bad_key");
  const { ciphertext, secret } = await encapsulate(publicKey);
  const { key, nonce } = keySchedule(secret, info);
  return concat(ciphertext, await aesSeal(key, nonce, additionalData, plaintext));
}

function keySchedule(sharedSecret, info) {
  const pskHash = labeledExtract(EMPTY, "psk_id_hash", EMPTY);
  const infoHash = labeledExtract(EMPTY, "info_hash", info);
  const context = concat(u8(0x00), pskHash, infoHash);
  const secret = labeledExtract(sharedSecret, "secret", EMPTY);
  return { key: labeledExpand(secret, "key", context, 32), nonce: labeledExpand(secret, "base_nonce", context, 12) };
}

const labeledExtract = (salt, label, input) => extract(sha256, concat(VERSION, SUITE_ID, ascii(label), input), salt);

const labeledExpand = (secret, label, info, length) =>
  expand(sha256, secret, concat(u16(length), VERSION, SUITE_ID, ascii(label), info), length);
