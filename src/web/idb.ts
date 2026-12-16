import type { QueueItem, QueueStore } from '../core/types';

const DB = 'inspection-demo';
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('queue', { keyPath: 'id' });
      req.result.createObjectStore('photos', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = run(t.objectStore(store));
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
  });
}

/** The queue on disk. On the phone this is a SQLite table; the engine cannot tell the difference. */
export class IdbQueueStore implements QueueStore {
  put = (item: QueueItem) => tx('queue', 'readwrite', (s) => s.put(item)).then(() => undefined);
  remove = (id: string) => tx('queue', 'readwrite', (s) => s.delete(id)).then(() => undefined);
  all = () => tx<QueueItem[]>('queue', 'readonly', (s) => s.getAll()).then((items) => items.sort((a, b) => a.createdAt - b.createdAt));
}

export type LocalPhoto = { id: string; unitId: string; thumb: string; fingerprint: string; size: number; takenAt: number; note?: string };

/** The local copy of every photo. It is kept after upload: nothing is deleted automatically. */
export const photos = {
  put: (p: LocalPhoto) => tx('photos', 'readwrite', (s) => s.put(p)).then(() => undefined),
  all: () => tx<LocalPhoto[]>('photos', 'readonly', (s) => s.getAll()).then((l) => l.sort((a, b) => b.takenAt - a.takenAt)),
};

export async function resetEverything() {
  localStorage.clear();
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(DB);
    req.onsuccess = req.onerror = req.onblocked = () => r(null);
  });
}
