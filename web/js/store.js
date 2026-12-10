// Lokale Datenbank (IndexedDB) – auf Windows (WebView2) und iPad (Safari) gleich.

const DB_NAME = 'coachd';
const DB_VERSION = 2; // 2: Tags, Tag-Gruppen, Teams, Meta

let dbPromise = null;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('drills')) db.createObjectStore('drills', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('plans')) db.createObjectStore('plans', { keyPath: 'id' });
      for (const name of ['tags', 'tagGroups', 'teams']) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      // Neuere Version in einem anderen Fenster: Verbindung freigeben, damit das Upgrade durchläuft
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function run(storeName, mode, action) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Schreibschutz (Nur-Lesen-Modus ohne gültige Lizenz): wirft vor jedem Schreiben.
let writeGuard = null;
let systemDepth = 0;
export function setWriteGuard(fn) { writeGuard = fn; }
const guard = () => { if (!systemDepth) writeGuard?.(); };

/** Schreiben der App selbst (Erst-Einrichtung, Daten-Umstellung) – auch im Nur-Lesen-Modus erlaubt. */
export async function systemWrite(fn) {
  systemDepth++;
  try { return await fn(); } finally { systemDepth--; }
}

function collection(storeName) {
  return {
    all: () => run(storeName, 'readonly', (s) => s.getAll()),
    get: (id) => run(storeName, 'readonly', (s) => s.get(id)),
    put: async (item) => { guard(); return run(storeName, 'readwrite', (s) => s.put(item)); },
    remove: async (id) => { guard(); return run(storeName, 'readwrite', (s) => s.delete(id)); },
    /** Mehrere Einträge in einem Rutsch speichern. */
    putAll: async (items) => { guard(); return run(storeName, 'readwrite', (s) => { items.forEach((item) => s.put(item)); }); },
    /** Alles löschen (nur fürs Wiederherstellen einer Sicherung). */
    clear: async () => { guard(); return run(storeName, 'readwrite', (s) => s.clear()); },
  };
}

export const drills = collection('drills');
export const plans = collection('plans');
export const tags = collection('tags');
export const tagGroups = collection('tagGroups');
export const teams = collection('teams');

/** Kleine Einstellungen und Merker (z. B. „Standard-Gruppen angelegt“). */
export const meta = {
  get: async (key) => (await run('meta', 'readonly', (s) => s.get(key)))?.value,
  set: (key, value) => run('meta', 'readwrite', (s) => s.put({ key, value })),
  remove: (key) => run('meta', 'readwrite', (s) => s.delete(key)),
};
