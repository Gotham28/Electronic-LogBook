import type { OutboxKind, OutboxStatus } from "./outbox-policy";

const DB_NAME = "elogbook-outbox";
const DB_VERSION = 1;
const STORE_NAME = "drafts";
const OWNER_INDEX = "ownerUserId";

export interface OutboxRecord {
  id: string;
  ownerUserId: number;
  kind: OutboxKind;
  createdAt: number;
  expiresAt: number;
  status: OutboxStatus;
  lastStatus?: number;
  lastMessage?: string;
  keyVersion: 1;
  iv: string;
  ciphertext: string;
}

export class OutboxUnavailableError extends Error {
  constructor(message = "Offline draft storage is unavailable on this device.") {
    super(message);
    this.name = "OutboxUnavailableError";
  }
}

/** Opens the IndexedDB outbox database, creating the drafts store on first use. */
export function openOutboxDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new OutboxUnavailableError());
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      reject(new OutboxUnavailableError());
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex(OWNER_INDEX, "ownerUserId", { unique: false });
      }
    };

    request.onblocked = () => {
      reject(new OutboxUnavailableError("Offline draft storage is blocked by another open tab."));
    };

    request.onerror = () => {
      reject(new OutboxUnavailableError());
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore close errors during version change.
        }
      };
      resolve(db);
    };
  });
}

function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, setResult: (value: T) => void) => void,
): Promise<T> {
  return openOutboxDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let settled = false;
        let result!: T;

        const finish = (cb: () => void) => {
          if (settled) return;
          settled = true;
          try {
            db.close();
          } catch {
            // Ignore close errors.
          }
          cb();
        };

        let tx: IDBTransaction;
        try {
          tx = db.transaction(STORE_NAME, mode);
        } catch {
          finish(() => reject(new OutboxUnavailableError()));
          return;
        }

        tx.oncomplete = () => finish(() => resolve(result));
        tx.onabort = () => finish(() => reject(new OutboxUnavailableError()));
        tx.onerror = () => finish(() => reject(new OutboxUnavailableError()));

        try {
          const store = tx.objectStore(STORE_NAME);
          run(store, (value) => {
            result = value;
          });
        } catch {
          finish(() => reject(new OutboxUnavailableError()));
        }
      }),
  );
}

/** Inserts or updates an encrypted draft record by id. */
export function putRecord(record: OutboxRecord): Promise<void> {
  return withStore<void>("readwrite", (store) => {
    store.put(record);
  });
}

/** Reads a single encrypted draft record by id. */
export function getRecord(id: string): Promise<OutboxRecord | undefined> {
  return withStore<OutboxRecord | undefined>("readonly", (store, setResult) => {
    const req = store.get(id);
    req.onsuccess = () => setResult(req.result as OutboxRecord | undefined);
  });
}

/** Reads all encrypted draft records from the store. */
export function getAllRecords(): Promise<OutboxRecord[]> {
  return withStore<OutboxRecord[]>("readonly", (store, setResult) => {
    const req = store.getAll();
    req.onsuccess = () => setResult((req.result as OutboxRecord[]) ?? []);
  });
}

/** Deletes a single draft record by id. */
export function deleteRecord(id: string): Promise<void> {
  return withStore<void>("readwrite", (store) => {
    store.delete(id);
  });
}

/** Clears every draft record from the store. */
export function clearAllRecords(): Promise<void> {
  return withStore<void>("readwrite", (store) => {
    store.clear();
  });
}

/** Counts draft records, optionally filtered by ownerUserId. */
export function countRecords(ownerUserId?: number): Promise<number> {
  return withStore<number>("readonly", (store, setResult) => {
    const req =
      ownerUserId !== undefined
        ? store.index(OWNER_INDEX).count(ownerUserId)
        : store.count();
    req.onsuccess = () => setResult(req.result ?? 0);
  });
}
