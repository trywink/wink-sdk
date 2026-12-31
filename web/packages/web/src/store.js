// What Wink keeps in this browser.

// In localStorage. RESOLVED: follow-ups the user ticked, "<channel>/<root id>" → what had been said (this device only).
export const RESOLVED = "wink-resolved-heard";
export const SENT = "wink-sent";
export const PLACE = "wink-place";
export const RECEIPTS = "wink-receipts";
export const HIDDEN = "wink-hidden";
export const LIGHT = "wink-light";
export const PANEL = "wink-panel";
// In IndexedDB: a copy of the rows that still have something to go.
export const WAITING = "queue";
// Files up to this size, in bytes, stay in this browser for «Retry».
export const KEEP = 30 * 1024 * 1024;

const FILES = "files";
let database = null;
// When the browser gives no IndexedDB.
const memory = new Map();

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("no IndexedDB"));
      return;
    }
    const request = indexedDB.open("wink", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(FILES);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function run(mode, operate, options, commitNow = false) {
  const opened = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = opened.transaction(FILES, mode, options);
    const request = operate(transaction.objectStore(FILES));
    if (commitNow) transaction.commit?.();
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

// Files kept in this browser (IndexedDB): what has not reached the server yet, and what «Retry» sends again.
export const store = {
  // Fails when the key is taken.
  reserve: (key, value) => run("readwrite", files => files.add(value, key)),
  // Acknowledging a delivery requires a commit. A copy in memory cannot survive a restart.
  commit: (key, value, commitNow = false) => run("readwrite", files => files.put(value, key), { durability: "strict" }, commitNow),
  put: (key, value, commitNow = false) =>
    run("readwrite", files => files.put(value, key), undefined, commitNow).catch(() => {
      memory.set(key, value);
    }),
  get: key =>
    run("readonly", files => files.get(key))
      .then(value => value || memory.get(key))
      .catch(() => memory.get(key)),
  // Removing a sent or discarded draft must report transaction failures.
  remove: key => run("readwrite", files => files.delete(key), { durability: "strict" }, true),
  del: key => {
    memory.delete(key);
    return run("readwrite", files => files.delete(key)).catch(() => {});
  },
  keys: () =>
    run("readonly", files => files.getAllKeys())
      .then(keys => keys.concat([...memory.keys()]))
      .catch(() => [...memory.keys()]),
};

// The channel a page is paired with, in localStorage and in IndexedDB: an app that clears the first, as many do when
// the user signs out, does not unpair Wink.
export const savedLink = {
  async get(key) {
    const valid = id => (typeof id === "string" && /^[a-f0-9]{32}$/.test(id) ? id : null);
    return valid(readLocal(key)) || valid(await store.get(key));
  },
  async set(key, id) {
    try {
      localStorage.setItem(key, id);
    } catch {
      forgetLocal(key); // full: never leave an older one
    }
    await store.put(key, id);
  },
};

// A browser set to block a site's data throws at any use of localStorage: undefined then, and null when there is none.
export function readLocal(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

export function forgetLocal(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Blocked.
  }
}

// What localStorage keeps under a key, or null.
export function readKept(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

// Changes what localStorage keeps under a key. Gives it as it is now, or null when it could not be changed.
export function rewriteKept(key, change) {
  try {
    const kept = JSON.parse(localStorage.getItem(key) || "{}") || {};
    change(kept);
    localStorage.setItem(key, JSON.stringify(kept));
    return kept;
  } catch {
    return null;
  }
}
