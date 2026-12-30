// The signatures of suite 1 (docs/SEALED-FORMAT.md#suite-1).
//
// Sign(label, data) is Composite ML-DSA, id-MLDSA65-Ed25519-SHA512 of RFC 10073 (OID 1.3.6.1.5.5.7.6.48; the same
// bytes as draft-ietf-lamps-pq-composite-sigs-19), with the label as its context string `ctx`:
//   M' = "CompositeAlgorithmSignatures2025" || "COMPSIG-MLDSA65-Ed25519-SHA512" || u8(len(ctx)) || ctx || SHA-512(data)
//   signature = ML-DSA-65.Sign(M', context = "COMPSIG-MLDSA65-Ed25519-SHA512") || Ed25519.Sign(M')
// Valid only when both halves verify.
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ascii, concat, u8 } from "./bytes.mjs";
import { ED25519_AT, SIZES, littleEndian, signingKeyProblem } from "./keys.mjs";
import { bytesOf, importKey, isNative, publicBytes, subtle } from "./web-crypto.mjs";

const PREFIX = ascii("CompositeAlgorithmSignatures2025");
const CONTEXT = ascii("COMPSIG-MLDSA65-Ed25519-SHA512");
const ML_DSA = { name: "ML-DSA-65", context: CONTEXT };
// The bytes of the signature's first half, the ML-DSA-65 one.
const ED25519_SIGNATURE_AT = 3309;

// M', what both halves sign.
export function signedMessage(label, data) {
  const context = typeof label === "string" ? ascii(label) : label;
  if (context.length > 255) throw new Error("context too long");
  return concat(PREFIX, CONTEXT, u8(context.length), context, sha512(data));
}

// The ML-DSA-65 half of a signing key, from its seed: its public key, and what signs with it.
export async function mlDSAKey(seed) {
  if (!isNative) {
    const { publicKey, secretKey } = ml_dsa65.keygen(seed);
    return { publicKey, sign: async message => ml_dsa65.sign(message, secretKey, { context: CONTEXT }) };
  }
  const key = await importKey("raw-seed", seed, "ML-DSA-65", ["sign"]);
  const publicKey = await publicBytes("raw-public", key, ["verify"]);
  return { publicKey, sign: async message => bytesOf(await subtle().sign(ML_DSA, key, message)) };
}

export async function verify(publicKey, label, data, signature) {
  try {
    if (signingKeyProblem(publicKey) || signature.length !== SIZES.signature) return false;
    const message = signedMessage(label, data);
    const mlDSA = { key: publicKey.slice(0, ED25519_AT), signature: signature.slice(0, ED25519_SIGNATURE_AT) };
    const ed = { key: publicKey.slice(ED25519_AT), signature: signature.slice(ED25519_SIGNATURE_AT) };
    if (!isStrict(ed.signature)) return false;
    return isNative ? await verifyNatively(message, mlDSA, ed) : verifyWithNoble(message, mlDSA, ed);
  } catch {
    return false;
  }
}

// With torsion-free A and R the cofactored and cofactorless equations agree.
function isStrict(signature) {
  const { Point } = ed25519;
  const isTorsionFree = Point.fromBytes(signature.slice(0, 32), false).isTorsionFree();
  return isTorsionFree && littleEndian(signature.slice(32)) < Point.Fn.ORDER;
}

const verifyWithNoble = (message, mlDSA, ed) =>
  ed25519.verify(ed.signature, message, ed.key, { zip215: false }) &&
  ml_dsa65.verify(mlDSA.signature, message, mlDSA.key, { context: CONTEXT });

async function verifyNatively(message, mlDSA, ed) {
  const edKey = await importKey("raw", ed.key, "Ed25519", ["verify"]);
  const mlDSAKey = await importKey("raw-public", mlDSA.key, "ML-DSA-65", ["verify"]);
  const isValid = await subtle().verify("Ed25519", edKey, ed.signature, message);
  return isValid && (await subtle().verify(ML_DSA, mlDSAKey, mlDSA.signature, message));
}
