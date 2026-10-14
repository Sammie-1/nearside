// IndexedDB VaultStore (FR-RH-2, NFR-10) for extension contexts (the engine worker). The
// database lives under the extension origin, never in page storage. Keys are stored as
// CryptoKey objects: structured clone keeps them non-extractable.

import type { ScopeRecord, VaultKeys, VaultStore } from "@nearside/engine";

const DB_NAME = "nearside-vault";
const DB_VERSION = 1;
const KEYS = "keys";
const SCOPES = "scopes";
const INSTALL_KEY = "install";

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => {
      resolve(r.result);
    };
    r.onerror = () => {
      reject(new Error("vault storage request failed"));
    };
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onerror = tx.onabort = () => {
      reject(new Error("vault storage transaction failed"));
    };
  });
}

export function openVaultDb(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = factory.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS);
      if (!db.objectStoreNames.contains(SCOPES)) db.createObjectStore(SCOPES, { keyPath: "scope" });
    };
    r.onsuccess = () => {
      resolve(r.result);
    };
    r.onerror = () => {
      reject(new Error("vault storage unavailable"));
    };
  });
}

export class IdbVaultStore implements VaultStore {
  constructor(private readonly db: IDBDatabase) {}

  private async write(store: string, fn: (s: IDBObjectStore) => void): Promise<void> {
    const tx = this.db.transaction(store, "readwrite");
    fn(tx.objectStore(store));
    await done(tx);
  }

  async getKeys(): Promise<VaultKeys | undefined> {
    const v: unknown = await request(this.db.transaction(KEYS).objectStore(KEYS).get(INSTALL_KEY));
    return v as VaultKeys | undefined;
  }

  putKeys(keys: VaultKeys): Promise<void> {
    return this.write(KEYS, (s) => s.put(keys, INSTALL_KEY));
  }

  async getScope(scope: string): Promise<ScopeRecord | undefined> {
    const v: unknown = await request(this.db.transaction(SCOPES).objectStore(SCOPES).get(scope));
    return v as ScopeRecord | undefined;
  }

  putScope(record: ScopeRecord): Promise<void> {
    return this.write(SCOPES, (s) => s.put(record));
  }

  deleteScope(scope: string): Promise<void> {
    return this.write(SCOPES, (s) => s.delete(scope));
  }

  async listScopes(): Promise<string[]> {
    const keys = await request(this.db.transaction(SCOPES).objectStore(SCOPES).getAllKeys());
    return keys.filter((k): k is string => typeof k === "string");
  }

  clearScopes(): Promise<void> {
    return this.write(SCOPES, (s) => s.clear());
  }
}
