// The public keys of suite 1 (docs/SEALED-FORMAT.md#suite-1): their sizes, their id, and whether each can be used.
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";

export const SIZES = {
  signingPublicKey: 1952 + 32, // ML-DSA-65 || Ed25519
  signature: 3309 + 64, // ML-DSA-65 || Ed25519
  receivingPublicKey: 1216, // X-Wing: ML-KEM-768 || X25519
  enc: 1120, // X-Wing ciphertext: ML-KEM-768 || X25519
  wrappedKey: 1120 + 32 + 16, // enc || AES-256-GCM(CEK)
  tag: 16,
  kid: 16,
};

// Where the second half of each one starts.
export const ED25519_AT = 1952;
export const X25519_AT = 1184;

const ML_KEM_MODULUS = 3329;
// The bytes of an ML-KEM-768 key that hold coefficients; a seed follows them.
const ML_KEM_COEFFICIENTS = 1152;

const X25519_P = (1n << 255n) - 19n;
const X25519_LOW_ORDER = [
  0n,
  1n,
  X25519_P - 1n,
  325606250916557431795983626356110631294008115727848805560023387167927233504n,
  39382357235489614581723060781553021112529911719440698176882885853963445705823n,
];

export const kid = signingPublicKey => sha256(signingPublicKey).slice(0, 16);

export const littleEndian = bytes => bytes.reduceRight((number, byte) => (number << 8n) | BigInt(byte), 0n);

// Null, or what is wrong. The signing key's Ed25519 half decodes canonically (y < p, no x = 0 with the sign bit set), is
// not of small order, and is torsion-free ([L]A is the identity).
export function signingKeyProblem(publicKey) {
  if (publicKey.length !== SIZES.signingPublicKey) return "length";
  let point;
  try {
    point = ed25519.Point.fromBytes(publicKey.subarray(ED25519_AT), false);
  } catch {
    return "ed25519 not canonical";
  }
  if (point.isSmallOrder()) return "ed25519 small order";
  return point.isTorsionFree() ? null : "ed25519 not torsion-free";
}

// Null, or what is wrong. The receiving key's ML-KEM-768 half passes the modulus check of FIPS 203, section 7.2, and the
// X25519 half is not of low order (X25519 of it under any clamped scalar is not all zero).
export function receivingKeyProblem(publicKey) {
  if (publicKey.length !== SIZES.receivingPublicKey) return "length";
  if (!isBelowModulus(publicKey.subarray(0, X25519_AT))) return "ml-kem modulus";
  return isLowOrder(publicKey.subarray(X25519_AT)) ? "x25519 low order" : null;
}

export function isLowOrder(x25519Key) {
  const number = littleEndian(x25519Key) & ((1n << 255n) - 1n);
  return X25519_LOW_ORDER.includes(number % X25519_P);
}

// Every three bytes hold two coefficients of 12 bits.
function isBelowModulus(encapsulationKey) {
  for (let index = 0; index < ML_KEM_COEFFICIENTS; index += 3) {
    const [low, middle, high] = encapsulationKey.subarray(index, index + 3);
    const first = low | ((middle & 0x0f) << 8);
    const second = (middle >> 4) | (high << 4);
    if (first >= ML_KEM_MODULUS || second >= ML_KEM_MODULUS) return false;
  }
  return true;
}
