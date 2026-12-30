// Suite 1 (docs/SEALED-FORMAT.md#suite-1): X-Wing (X25519 with ML-KEM-768, draft-connolly-cfrg-xwing-kem-11) in HPKE
// for reading, Composite ML-DSA (RFC 10073: ML-DSA-65 with Ed25519) for signing, AES-256-GCM, SHA-256. Written over the
// noble libraries; vectors.mjs cross-checks every value against two other implementations (Node's OpenSSL and hpke-js).

import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem768_x25519 as xwing } from '@noble/post-quantum/hybrid.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { extract, expand } from '@noble/hashes/hkdf.js';
import { gcm } from '@noble/ciphers/aes.js';

export const SUITE = 1;

export const SIZES = {
  signingPublicKey: 1952 + 32, // ML-DSA-65 || Ed25519
  signature: 3309 + 64, // ML-DSA-65 || Ed25519
  receivingPublicKey: 1216, // X-Wing: ML-KEM-768 || X25519
  enc: 1120, // X-Wing ciphertext: ML-KEM-768 || X25519
  wrappedKey: 1120 + 32 + 16, // enc || AES-256-GCM(CEK)
  tag: 16,
  kid: 16,
};

export const HPKE_IDS = { kem: 0x647a, kdf: 0x0001, aead: 0x0002 };

const te = new TextEncoder();
export const ascii = (s) => te.encode(s);
export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
export const u8 = (n) => Uint8Array.of(n);
export const u16 = (n) => Uint8Array.of(n >>> 8, n & 0xff);
export const u32 = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
export const u64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };
export const hex = (b) => Buffer.from(b).toString('hex');
export const unhex = (s) => new Uint8Array(Buffer.from(s, 'hex'));
export const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Deterministic test bytes: SHA-256(label || 0x00 || u32 counter), concatenated. Used only to make vectors.
export function testBytes(label, n) {
  const out = [];
  for (let i = 0; out.length * 32 < n; i++) out.push(sha256(concat(ascii(label), u8(0), u32(i))));
  return concat(...out).slice(0, n);
}

// ── Keys ──────────────────────────────────────────────────────────────────────────────────────────────────

// A signing key pair from its two seeds: ML-DSA-65's ξ (FIPS 204 KeyGen_internal) and Ed25519's (RFC 8032).
export function signingKey(mldsaSeed, ed25519Seed) {
  const m = ml_dsa65.keygen(mldsaSeed);
  const publicKey = concat(m.publicKey, ed25519.getPublicKey(ed25519Seed));
  return { publicKey, mldsaSecret: m.secretKey, ed25519Seed, kid: kid(publicKey) };
}

// A receiving key pair from its 32-byte X-Wing seed.
export function receivingKey(seed) {
  const k = xwing.keygen(seed);
  return { publicKey: k.publicKey, seed: k.secretKey };
}

export const kid = (signingPublicKey) => sha256(signingPublicKey).slice(0, 16);

// ── Signatures ────────────────────────────────────────────────────────────────────────────────────────────

// Sign(label, data) is Composite ML-DSA, id-MLDSA65-Ed25519-SHA512 of RFC 10073 (OID 1.3.6.1.5.5.7.6.48; the same
// bytes as draft-ietf-lamps-pq-composite-sigs-19), with the
// label as its context string `ctx`:
//   M' = "CompositeAlgorithmSignatures2025" || "COMPSIG-MLDSA65-Ed25519-SHA512" || u8(len(ctx)) || ctx || SHA-512(data)
//   signature = ML-DSA-65.Sign(M', context = "COMPSIG-MLDSA65-Ed25519-SHA512") || Ed25519.Sign(M')
// Valid only when both halves verify.
const COMPOSITE_PREFIX = ascii('CompositeAlgorithmSignatures2025');
const COMPOSITE_LABEL = ascii('COMPSIG-MLDSA65-Ed25519-SHA512');

export function signedMessage(label, data) {
  const ctx = typeof label === 'string' ? ascii(label) : label;
  if (ctx.length > 255) throw new Error('context too long');
  return concat(COMPOSITE_PREFIX, COMPOSITE_LABEL, u8(ctx.length), ctx, sha512(data));
}

export function sign(key, label, data, { hedge } = {}) {
  const m = signedMessage(label, data);
  const a = ml_dsa65.sign(m, key.mldsaSecret, { context: COMPOSITE_LABEL, extraEntropy: hedge ?? false });
  // ed25519Half: only for vectors that need a crafted Ed25519 half (a key of small order).
  const b = key.ed25519Half ? key.ed25519Half(m) : ed25519.sign(m, key.ed25519Seed);
  return concat(a, b);
}

// Never throws: anything it cannot check (a context over 255 bytes, a wrong length) is false.
export function verify(signingPublicKey, label, data, signature) {
  if (signingPublicKey.length !== SIZES.signingPublicKey || signature.length !== SIZES.signature) return false;
  let m;
  try { m = signedMessage(label, data); } catch { return false; }
  let okA = false, okB = false;
  try { okA = ml_dsa65.verify(signature.subarray(0, 3309), m, signingPublicKey.subarray(0, 1952), { context: COMPOSITE_LABEL }); } catch { okA = false; }
  okB = ed25519VerifyStrict(signature.subarray(3309), m, signingPublicKey.subarray(1952));
  return okA && okB;
}

// Ed25519 verification as docs/SEALED-FORMAT.md#signatures fixes it (RFC 8032, section 5.1.7, with every choice the RFC
// leaves open made): S < L; A and R decode with y < p (and not x = 0 with the sign bit set); A is not of small order; and the encoding
// of [S]B − [k]A is R, byte for byte (the cofactorless equation, which a non-canonical or mixed-order R fails).
const EdPoint = ed25519.Point;
const ED_L = EdPoint.Fn.ORDER;
const leNumber = (b) => b.reduceRight((n, x) => (n << 8n) | BigInt(x), 0n);
export const leBytes = (n, len = 32) => Uint8Array.from({ length: len }, (_, i) => Number((n >> BigInt(8 * i)) & 0xffn));
export function ed25519VerifyStrict(sig, msg, publicKey) {
  if (sig.length !== 64 || publicKey.length !== 32) return false;
  const rBytes = sig.subarray(0, 32);
  const S = leNumber(sig.subarray(32));
  if (S >= ED_L) return false;
  let A, R;
  try { A = EdPoint.fromBytes(publicKey, false); R = EdPoint.fromBytes(rBytes, false); } catch { return false; }
  if (A.isSmallOrder()) return false;
  const k = leNumber(sha512(concat(rBytes, publicKey, msg))) % ED_L;
  const r2 = EdPoint.BASE.multiplyUnsafe(S).subtract(A.multiplyUnsafe(k));
  return equal(r2.toBytes(), rBytes);
}
export { EdPoint, ED_L, leNumber };

// ── Keys refused where they enter: what Wink Cloud, a host and a device check of a public key ─────────────────────

// The signing key's Ed25519 half: decodes canonically (y < p, no x = 0 with the sign bit set), is not of small order,
// and is torsion-free ([L]A is the identity). Answers null, or what is wrong.
export function signingKeyProblem(publicKey) {
  if (publicKey.length !== SIZES.signingPublicKey) return 'length';
  let A;
  try { A = EdPoint.fromBytes(publicKey.subarray(1952), false); } catch { return 'ed25519 not canonical'; }
  if (A.isSmallOrder()) return 'ed25519 small order';
  if (!A.isTorsionFree()) return 'ed25519 not torsion-free';
  return null;
}

// The receiving key: ML-KEM-768's encapsulation key passes the modulus check of FIPS 203, section 7.2 (every 12-bit
// coefficient below q = 3329), and the X25519 half is not of low order (X25519 of it under any clamped scalar is not all zero).
export const X25519_P = (1n << 255n) - 19n;
export const X25519_LOW_ORDER = [0n, 1n, X25519_P - 1n,
  325606250916557431795983626356110631294008115727848805560023387167927233504n,
  39382357235489614581723060781553021112529911719440698176882885853963445705823n];
export function x25519LowOrder(u32bytes) {
  const u = leNumber(u32bytes) & ((1n << 255n) - 1n);
  return X25519_LOW_ORDER.includes(u % X25519_P);
}
export function mlkemModulusOk(ek) {
  for (let i = 0; i < 1152; i += 3) {
    const a = ek[i] | ((ek[i + 1] & 0x0f) << 8), b = (ek[i + 1] >> 4) | (ek[i + 2] << 4);
    if (a >= 3329 || b >= 3329) return false;
  }
  return true;
}
export function receivingKeyProblem(publicKey) {
  if (publicKey.length !== SIZES.receivingPublicKey) return 'length';
  if (!mlkemModulusOk(publicKey.subarray(0, 1184))) return 'ml-kem modulus';
  if (x25519LowOrder(publicKey.subarray(1184))) return 'x25519 low order';
  return null;
}

// X-Wing's encapsulation built by hand with a chosen ct_X and shared X25519 secret: only for vectors of what a reader
// must refuse (a low-order ct_X sealed with ss_X = 0, which X-Wing draft-11, section 5.5, alone would open).
export function hpkeSealCraftedX(recipientPublicKey, info, aad, plaintext, mseed, ctX, ssX) {
  const pkM = recipientPublicKey.subarray(0, 1184), pkX = recipientPublicKey.subarray(1184);
  const { cipherText: ctM, sharedSecret: ssM } = ml_kem768.encapsulate(pkM, mseed);
  const sharedSecret = sha3_256(concat(ssM, ssX, ctX, pkX, Uint8Array.of(0x5c, 0x2e, 0x2f, 0x2f, 0x5e, 0x5c)));
  const { key, baseNonce } = keySchedule(sharedSecret, info);
  return { enc: concat(ctM, ctX), ct: gcm(key, baseNonce, aad).encrypt(plaintext) };
}

// ── HPKE (RFC 9180), base mode, single shot, with X-Wing as the KEM ─────────────────────────────────────────

const SUITE_ID = concat(ascii('HPKE'), u16(HPKE_IDS.kem), u16(HPKE_IDS.kdf), u16(HPKE_IDS.aead));
const labeledExtract = (salt, label, ikm) => extract(sha256, concat(ascii('HPKE-v1'), SUITE_ID, ascii(label), ikm), salt);
const labeledExpand = (prk, label, info, L) =>
  expand(sha256, prk, concat(u16(L), ascii('HPKE-v1'), SUITE_ID, ascii(label), info), L);

export function keySchedule(sharedSecret, info) {
  const empty = new Uint8Array(0);
  const pskIdHash = labeledExtract(empty, 'psk_id_hash', empty);
  const infoHash = labeledExtract(empty, 'info_hash', info);
  const context = concat(u8(0x00), pskIdHash, infoHash);
  const secret = labeledExtract(sharedSecret, 'secret', empty);
  return { key: labeledExpand(secret, 'key', context, 32), baseNonce: labeledExpand(secret, 'base_nonce', context, 12) };
}

// eseed: the 64 bytes of X-Wing's EncapsulateDerand (ML-KEM's m, then X25519's ephemeral secret). Random in use.
// A sender refuses to seal to a receiving key that would be refused where it enters.
export function hpkeSeal(recipientPublicKey, info, aad, plaintext, eseed) {
  const problem = receivingKeyProblem(recipientPublicKey);
  if (problem) throw new Error(`will not seal to this key: ${problem}`);
  const { cipherText: enc, sharedSecret } = xwing.encapsulate(recipientPublicKey, eseed);
  const { key, baseNonce } = keySchedule(sharedSecret, info);
  return { enc, sharedSecret, key, baseNonce, ct: gcm(key, baseNonce, aad).encrypt(plaintext) };
}

// A reader refuses a ct_X of low order, which X-Wing draft-11, section 5.5, alone would decapsulate.
export function hpkeOpen(recipientSeed, enc, info, aad, ct) {
  if (enc.length !== SIZES.enc || x25519LowOrder(enc.subarray(1088))) throw new Error('enc refused');
  const sharedSecret = xwing.decapsulate(enc, recipientSeed);
  const { key, baseNonce } = keySchedule(sharedSecret, info);
  return gcm(key, baseNonce, aad).decrypt(ct);
}

// ── AES-256-GCM ───────────────────────────────────────────────────────────────────────────────────────────

export const aesSeal = (key, nonce, aad, pt) => gcm(key, nonce, aad).encrypt(pt);
export const aesOpen = (key, nonce, aad, ct) => gcm(key, nonce, aad).decrypt(ct);

// ── Files ─────────────────────────────────────────────────────────────────────────────────────────────────

export const CHUNK = 1 << 20; // 1 MiB of plaintext per chunk

export const chunkNonce = (index, last) => concat(new Uint8Array(7), u32(index), u8(last ? 1 : 0));

export function sealFile(key, plaintext) {
  const chunks = [];
  const count = Math.max(1, Math.ceil(plaintext.length / CHUNK));
  for (let i = 0; i < count; i++) {
    const part = plaintext.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, plaintext.length));
    chunks.push(aesSeal(key, chunkNonce(i, i === count - 1), new Uint8Array(0), part));
  }
  const ciphertext = concat(...chunks);
  return { ciphertext, chunks, sha256: sha256(ciphertext) };
}

export function openFile(key, ciphertext) {
  const out = [];
  const step = CHUNK + SIZES.tag;
  const count = Math.max(1, Math.ceil(ciphertext.length / step));
  for (let i = 0; i < count; i++) {
    const part = ciphertext.subarray(i * step, Math.min((i + 1) * step, ciphertext.length));
    out.push(aesOpen(key, chunkNonce(i, i === count - 1), new Uint8Array(0), part));
  }
  return concat(...out);
}

export const fileCiphertextSize = (plainSize) => plainSize + SIZES.tag * Math.max(1, Math.ceil(plainSize / CHUNK));

export { sha256, sha512, hmac, ed25519, ml_dsa65, x25519 };
