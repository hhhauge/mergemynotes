// Remembers the latest merged file in the browser's local storage (IndexedDB), on this device only.
const DB = "mergemynotes";
const STORE = "kv";

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export interface StoredMerge { name: string; date: string; bytes: Uint8Array }

export const saveLastMerge = (m: StoredMerge) => tx("readwrite", (s) => s.put(m, "lastMerge")).catch(() => undefined);
export const loadLastMerge = () => tx<StoredMerge | undefined>("readonly", (s) => s.get("lastMerge")).catch(() => undefined);
