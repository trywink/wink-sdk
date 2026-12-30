// The keys that a browser and a computer agree on while they are linked, and the number that both show
// (docs/PROTOCOL.md). The computer promises its values before it, or the relay, can know the browser's.
export const P384 = { name: "ECDH", namedCurve: "P-384" };

const LABELS = {
  commitment: "Wink Link v3 commit",
  transcript: "Wink Link v3",
  number: "Wink Link v3 number",
  box: "Wink Link v3 box",
};

const POINT_LENGTH = 97;
const UNCOMPRESSED = 4;
const NONCE_LENGTH = 12;
const BOX_LENGTH = 111;

const utf8 = new TextEncoder();
const { subtle } = globalThis.crypto;

// An answer that is not what it should be is a refusal: the network is not to blame.
export const malformed = text => Object.assign(new Error(text), { code: "malformed" });

export const encodeBase64 = bytes => btoa(String.fromCharCode(...bytes));

// Nothing is hashed, nor opened, before its length is known to be right.
export function decodeBase64(text, length) {
  let bytes = null;
  try {
    bytes = Uint8Array.from(atob(text), character => character.charCodeAt(0));
  } catch {
    // Refused below.
  }
  if (bytes?.length !== length || encodeBase64(bytes) !== text) throw malformed("Malformed answer");
  return bytes;
}

// The key of the computer, and its bytes.
export async function publicKey(text) {
  const raw = decodeBase64(text, POINT_LENGTH);
  if (raw[0] !== UNCOMPRESSED) throw malformed("Malformed key");
  try {
    return { raw, key: await subtle.importKey("raw", raw, P384, false, []) };
  } catch {
    throw malformed("Malformed key");
  }
}

export const commitment = (hostKey, hostNonce) => digest(LABELS.commitment, hostKey, hostNonce);

export const transcript = ({ origin, code, name, hostKey, hostNonce, deviceKey, deviceNonce }) =>
  digest(LABELS.transcript, ...[origin, code, name, hostKey, hostNonce, deviceKey, deviceNonce].map(withLength));

// Eight digits in pairs, which the person compares.
export async function number(agreed) {
  const view = new DataView((await digest(LABELS.number, agreed)).buffer);
  const digits = String((view.getUint16(0) * 2 ** 32 + view.getUint32(2)) % 1e8).padStart(8, "0");
  return digits.replace(/..(?=.)/g, "$& ");
}

// What the computer sealed for this browser: the reference of an invitation.
export async function open(box, privateKey, hostKey, agreed) {
  const sealed = decodeBase64(box, BOX_LENGTH);
  const shared = await subtle.deriveBits({ name: "ECDH", public: hostKey }, privateKey, 384);
  const secret = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const derivation = { name: "HKDF", hash: "SHA-256", salt: agreed, info: utf8.encode(LABELS.box) };
  const key = await subtle.deriveKey(derivation, secret, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const nonce = sealed.slice(0, NONCE_LENGTH);
  const plain = await subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, sealed.slice(NONCE_LENGTH));
  return new TextDecoder("utf-8", { fatal: true }).decode(plain);
}

async function digest(label, ...parts) {
  return new Uint8Array(await subtle.digest("SHA-256", joined([utf8.encode(label + "\0"), ...parts])));
}

// Its length in two bytes, and then it.
function withLength(value) {
  const bytes = typeof value === "string" ? utf8.encode(value) : value;
  return joined([Uint8Array.of(bytes.length >> 8, bytes.length & 255), bytes]);
}

function joined(parts) {
  const all = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
}
