// The browser's own cryptography.
import { fixed } from "./bytes.mjs";

export const subtle = () => crypto.subtle;

// Whether it has the post-quantum algorithms, and what gives the public half of a private key. Without them, noble does it.
export const isNative = typeof crypto.subtle?.encapsulateBits === "function" && typeof crypto.subtle.getPublicKey === "function";

export const bytesOf = buffer => new Uint8Array(buffer);
export const importKey = (format, key, algorithm, uses, isExtractable = false) =>
  subtle().importKey(format, key, algorithm, isExtractable, uses);

// The raw public half of a private key.
export async function publicBytes(format, privateKey, uses) {
  return bytesOf(await subtle().exportKey(format, await subtle().getPublicKey(privateKey, uses)));
}

async function aesGcm(operation, key, nonce, additionalData, data) {
  const imported = await importKey("raw", fixed(key, 32), { name: "AES-GCM" }, [operation]);
  return bytesOf(await subtle()[operation]({ name: "AES-GCM", iv: nonce, additionalData, tagLength: 128 }, imported, data));
}

export const aesSeal = (key, nonce, additionalData, data) => aesGcm("encrypt", key, nonce, additionalData, data);
export const aesOpen = (key, nonce, additionalData, data) => aesGcm("decrypt", key, nonce, additionalData, data);
