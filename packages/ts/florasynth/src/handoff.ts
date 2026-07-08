import type { TreeSpec } from "./types.js";

// The studio is a separate top-level (isolated) page, so it can't call back into
// the app's runtime directly. Instead it drops the baked tree in same-origin
// IndexedDB and navigates back; the app reads it on load and persists it in a
// mode-aware way (S3 on hosted, IndexedDB on on-device). IndexedDB is shared per
// origin regardless of cross-origin isolation, so the handoff survives the trip.

const DB_NAME = "pendi-tree-studio";
const STORE = "handoff";
const KEY = "pending";

export interface TreeHandoff {
  /** User-facing name for the library item. */
  name: string;
  spec: TreeSpec;
  /** Encoded BakedTree (see codec.encodeBakedTree). */
  blob: ArrayBuffer;
  /** PNG thumbnail of the mature tree. */
  thumbnail: Blob;
  createdAt: string;
  /** Set when the studio session was launched FROM the native app (the mobile
   *  web handoff): the consuming web page must not place a widget on its own
   *  boards — the widget belongs on the phone's board, so it hands the saved
   *  item id back via the `pendi://tree/planted` deep link instead. Absent on
   *  ordinary (same-device) studio sessions and on old handoffs. */
  origin?: "app";
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const store = db.transaction(STORE, mode).objectStore(STORE);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export function writeHandoff(handoff: TreeHandoff): Promise<IDBValidKey> {
  return tx("readwrite", (s) => s.put(handoff, KEY));
}

export function readHandoff(): Promise<TreeHandoff | null> {
  return tx<TreeHandoff | undefined>("readonly", (s) => s.get(KEY)).then(
    (v) => v ?? null,
  );
}

/**
 * Atomically read AND remove the handoff in a single readwrite transaction.
 * IndexedDB serializes overlapping transactions on the store, so two racing
 * readers (a double mount, the dashboard + the library page) can't both consume
 * the same baked tree — the first wins, the rest get null. Use this, not
 * read-then-clear, to make consumption exactly-once.
 */
export async function takeHandoff(): Promise<TreeHandoff | null> {
  const db = await openDb();
  try {
    return await new Promise<TreeHandoff | null>((resolve, reject) => {
      const store = db.transaction(STORE, "readwrite").objectStore(STORE);
      const get = store.get(KEY);
      get.onsuccess = () => {
        const value = get.result as TreeHandoff | undefined;
        if (value !== undefined) store.delete(KEY);
        resolve(value ?? null);
      };
      get.onerror = () => reject(get.error);
    });
  } finally {
    db.close();
  }
}

export function clearHandoff(): Promise<void> {
  return tx("readwrite", (s) => s.delete(KEY)).then(() => undefined);
}
