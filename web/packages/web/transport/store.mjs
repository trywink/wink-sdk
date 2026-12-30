// What the transport of a channel keeps in this browser.
const RECORDS = "records";

// One origin may have several tabs and several channels. A Web Lock covers each
// read/modify/write sequence, including the network round trip for a send.
export function channelStore(scope) {
  const opening = openDatabase();
  const reading = async ask => settled((await opening).transaction(RECORDS, "readonly"), ask);
  const writing = async ask => settled((await opening).transaction(RECORDS, "readwrite"), ask);
  return {
    get: key => reading(records => records.get([scope, key])),
    put: (key, value) => writing(records => records.put(value, [scope, key])),
    del: key => writing(records => records.delete([scope, key])),
    // Forgets everything of the channel but one record.
    async clear(except) {
      await writing(records => {
        const request = records.openCursor(IDBKeyRange.bound([scope], [scope, []]));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (cursor.key[1] !== except) cursor.delete();
          cursor.continue();
        };
        return request;
      });
    },
    lock: (name, action) => navigator.locks.request("wink:" + scope + ":" + name, action),
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wink-transport-1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(RECORDS);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

// What a request gives, once its transaction is complete.
function settled(transaction, ask) {
  return new Promise((resolve, reject) => {
    const request = ask(transaction.objectStore(RECORDS));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}
