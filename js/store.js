// Local-only persistence: settings in localStorage and saved "Lookings" in IndexedDB.
// Prefix is scoped to `looking.` so it never collides with other apps on the same origin.

const PREFIX = 'looking.';
const DB_NAME = 'looking-journal';
const STORE_NAME = 'entries';

export const settings = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  },
  remove(key) {
    localStorage.removeItem(PREFIX + key);
  },
};

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function runTx(mode, work) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const req = work(tx.objectStore(STORE_NAME));
    tx.oncomplete = () => {
      db.close();
      resolve(req && req.result);
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function listJournal() {
  const rows = await runTx('readonly', (store) => store.getAll());
  return (rows || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function saveJournalEntry(entry) {
  return runTx('readwrite', (store) => store.put(entry));
}

export function deleteJournalEntry(id) {
  return runTx('readwrite', (store) => store.delete(id));
}

export function clearJournal() {
  return runTx('readwrite', (store) => store.clear());
}
