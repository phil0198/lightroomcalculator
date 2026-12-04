// History stored in this browser's IndexedDB. Nothing is uploaded.
const DB = "lrcalc", STORE = "analyses", VERSION = 1;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; });
    t.oncomplete = () => { db.close(); resolve(result); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}
const req2p = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const saveEntry = (entry) => tx("readwrite", (s) => req2p(s.put({ ...entry, updatedAt: Date.now() })));
export const getEntry = (id) => tx("readonly", (s) => req2p(s.get(id)));
export const deleteEntry = (id) => tx("readwrite", (s) => req2p(s.delete(id)));
export const clearHistory = () => tx("readwrite", (s) => req2p(s.clear()));
export async function listEntries() {
  const all = await tx("readonly", (s) => req2p(s.getAll()));
  return (all || []).sort((a, b) => b.updatedAt - a.updatedAt);
}
