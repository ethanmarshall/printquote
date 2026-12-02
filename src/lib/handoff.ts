import type { ImportItem } from '../store/app';

/**
 * Files handed over by the site PrintQuote is served from (EncloSURE's "Price it in Print quote").
 * That page puts `{ files: [{ name, data: ArrayBuffer }], at }` into this browser's IndexedDB
 * (database `printquote-handoff`, store `files`) under a one-time id and opens `#handoff=<id>`.
 * Both pages are on the same site, so they share the database. The entry is deleted once read.
 */
export const HANDOFF_DB = 'printquote-handoff';
const STORE = 'files';
const MAX_AGE_MS = 10 * 60 * 1000;

/** The hand-off id in a URL hash such as `#handoff=abc123`, or null. */
export function handoffId(hash: string): string | null {
  const m = /(?:^#|&)handoff=([\w-]{6,80})(?:&|$)/.exec(hash);
  return m ? m[1] : null;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDOFF_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB failed'));
  });
}

/** Read and delete the files left under *id*. Old, missing or malformed entries give an empty list. */
export async function takeHandoff(id: string, now = Date.now()): Promise<ImportItem[]> {
  const db = await open();
  try {
    const rec = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const get = store.get(id);
      get.onsuccess = () => {
        store.delete(id);
        resolve(get.result);
      };
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB failed'));
    });
    if (!rec || typeof rec !== 'object') return [];
    const { files, at } = rec as { files?: unknown; at?: unknown };
    if (typeof at === 'number' && now - at > MAX_AGE_MS) return [];
    if (!Array.isArray(files)) return [];
    return files
      .filter(
        (f): f is { name: string; data: ArrayBuffer } =>
          !!f && typeof (f as { name?: unknown }).name === 'string' && (f as { data?: unknown }).data instanceof ArrayBuffer,
      )
      .map((f) => ({ name: f.name.slice(0, 200), buffer: f.data }));
  } finally {
    db.close();
  }
}

/** Put files where takeHandoff() finds them (what the hosting site does; used by the tests). */
export async function putHandoff(id: string, files: { name: string; data: ArrayBuffer }[], at = Date.now()): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ files, at }, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB failed'));
    });
  } finally {
    db.close();
  }
}
