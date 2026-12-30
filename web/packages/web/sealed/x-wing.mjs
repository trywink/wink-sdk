// X-Wing, how suite 1 shares a secret (docs/SEALED-FORMAT.md#suite-1): ML-KEM-768 and X25519 together.
import { sha3_256, shake256 } from "@noble/hashes/sha3.js";
import { ml_kem768_x25519 as noble } from "@noble/post-quantum/hybrid.js";
import { concat, unhex } from "./bytes.mjs";
import { X25519_AT } from "./keys.mjs";
import { bytesOf, importKey, isNative, publicBytes, subtle } from "./web-crypto.mjs";

const LABEL = unhex("5c2e2f2f5e5c");
// What goes before the 32 bytes of an X25519 key in PKCS #8.
const PKCS8 = unhex("302e020100300506032b656e04220420");
const ML_KEM = { name: "ML-KEM-768" };
const X25519 = { name: "X25519" };
// The bytes of a ciphertext's first half, the ML-KEM-768 one.
const X25519_CIPHERTEXT_AT = 1088;

// A receiving key from its 32-byte seed: its public key, and what recovers the secret of a ciphertext.
export async function receivingKey(seed) {
  if (!isNative) {
    const secretKey = seed.slice();
    const { publicKey } = noble.keygen(seed);
    return { publicKey, decapsulate: async ciphertext => noble.decapsulate(ciphertext, secretKey) };
  }
  // SHAKE256 to 96 bytes, then each half.
  const expanded = shake256(seed, { dkLen: 96 });
  const mlKEMKey = await importKey("raw-seed", expanded.slice(0, 64), ML_KEM, ["decapsulateBits"]);
  const x25519Key = await importKey("pkcs8", concat(PKCS8, expanded.slice(64, 96)), X25519, ["deriveBits"]);
  const x25519Public = await publicBytes("raw", x25519Key, []);
  const publicKey = concat(await publicBytes("raw-public", mlKEMKey, ["encapsulateBits"]), x25519Public);
  const decapsulate = async ciphertext => {
    const mlKEMSecret = await subtle().decapsulateBits(ML_KEM, mlKEMKey, ciphertext.slice(0, X25519_CIPHERTEXT_AT));
    const ephemeral = ciphertext.slice(X25519_CIPHERTEXT_AT);
    const x25519Secret = await agree(x25519Key, ephemeral);
    return combine(bytesOf(mlKEMSecret), x25519Secret, ephemeral, x25519Public);
  };
  return { publicKey, decapsulate };
}

// A new secret for a public key, and the ciphertext that takes it there.
export async function encapsulate(publicKey) {
  if (!isNative) {
    const { cipherText, sharedSecret } = noble.encapsulate(publicKey);
    return { ciphertext: cipherText, secret: sharedSecret };
  }
  const mlKEMKey = await importKey("raw-public", publicKey.slice(0, X25519_AT), ML_KEM, ["encapsulateBits"], true);
  const encapsulated = await subtle().encapsulateBits(ML_KEM, mlKEMKey);
  // Its name changed between versions of the browsers.
  const mlKEMSecret = bytesOf(encapsulated.sharedKey ?? encapsulated.sharedSecret);
  const x25519Public = publicKey.slice(X25519_AT);
  const { privateKey, publicKey: ephemeralKey } = await subtle().generateKey(X25519, false, ["deriveBits"]);
  const ephemeral = bytesOf(await subtle().exportKey("raw", ephemeralKey));
  const x25519Secret = await agree(privateKey, x25519Public);
  return {
    ciphertext: concat(bytesOf(encapsulated.ciphertext), ephemeral),
    secret: combine(mlKEMSecret, x25519Secret, ephemeral, x25519Public),
  };
}

async function agree(privateKey, publicKey) {
  const peer = await importKey("raw", publicKey, X25519, [], true);
  return bytesOf(await subtle().deriveBits({ ...X25519, public: peer }, privateKey, 256));
}

const combine = (mlKEMSecret, x25519Secret, ephemeral, x25519Public) =>
  sha3_256(concat(mlKEMSecret, x25519Secret, ephemeral, x25519Public, LABEL));
