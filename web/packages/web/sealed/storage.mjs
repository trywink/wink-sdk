// The keys of this browser, kept in IndexedDB until its link is no more.
//
// The key that signs cannot be taken out of the browser. The two that open what arrives can, by any script of this same origin.
import { random } from "./bytes.mjs";
import { identity } from "./suite.mjs";
import { bytesOf, subtle } from "./web-crypto.mjs";

const KEYS = "keys";
const AES = { name: "AES-GCM" };

// The identity of a slot, made the first time.
export async function deviceIdentity(slot) {
  const database = await openDatabase();
  try {
    const row = (await readRow(database, slot)) ?? (await addRow(database, slot, await generate()));
    const { ed, pub, wrapping, iv, wrapped } = row;
    if (wrapping.extractable || ed.extractable) throw new Error("extractable key");
    const seeds = bytesOf(await subtle().decrypt({ ...AES, iv, additionalData: pub }, wrapping, wrapped));
    try {
      return await identity(seeds.subarray(0, 32), ed, pub, seeds.subarray(32));
    } finally {
      seeds.fill(0);
    }
  } finally {
    database.close();
  }
}

// Deletes the identity of a slot, whose link is no more.
export async function forgetIdentity(slot) {
  const database = await openDatabase();
  try {
    await settled(database.transaction(KEYS, "readwrite"), keys => keys.delete(slot));
  } finally {
    database.close();
  }
}

// The browser cannot keep the seeds of the post-quantum halves as keys: they are kept encrypted with one that it can.
async function generate() {
  const { privateKey, publicKey } = await subtle().generateKey("Ed25519", false, ["sign", "verify"]);
  const wrapping = await subtle().generateKey({ ...AES, length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = random(12);
  const pub = bytesOf(await subtle().exportKey("raw", publicKey));
  const wrapped = await subtle().encrypt({ ...AES, iv, additionalData: pub }, wrapping, random(64));
  return { ed: privateKey, pub, wrapping, iv, wrapped };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wink-sealed-1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(KEYS);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

const readRow = (database, slot) => settled(database.transaction(KEYS, "readonly"), keys => keys.get(slot));

// One atomic row per origin. Concurrent tabs keep the first committed identity.
async function addRow(database, slot, candidate) {
  const kept = await settled(database.transaction(KEYS, "readwrite"), keys => {
    const request = keys.get(slot);
    request.onsuccess = () => {
      if (request.result === undefined) keys.add(candidate, slot);
    };
    return request;
  });
  return kept ?? candidate;
}

// What a request gives, once its transaction is complete.
function settled(transaction, ask) {
  return new Promise((resolve, reject) => {
    const request = ask(transaction.objectStore(KEYS));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}
