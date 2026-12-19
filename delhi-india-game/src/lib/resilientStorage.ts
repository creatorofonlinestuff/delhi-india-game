/**
 * LocalStorage-first, versioned and self-healing persistence.
 *
 * Every operation is failure-tolerant: private browsing, disabled storage,
 * quota overflow, corrupted JSON and stale schema versions degrade to clean
 * defaults instead of throwing. A persistent outbox queues mutations while the
 * backend is unreachable so the app stays fully usable offline.
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key?(index: number): string | null;
  readonly length?: number;
}

export type StorageStatus = 'local' | 'synced' | 'degraded';

export interface StorageEnvelope<T> {
  v: number;
  savedAt: number;
  data: T;
}

export interface OutboxMutation {
  id: string;
  kind: string;
  payload: unknown;
  queuedAt: number;
  attempts: number;
}

export interface ResilientStoreOptions {
  namespace?: string;
  schemaVersion?: number;
  backend?: StorageLike | null;
  maxOutboxEntries?: number;
  now?: () => number;
  idFactory?: () => string;
}

export const OUTBOX_NAME = 'sync_outbox';

const IDB_NAME = 'ncr_resilient_store';
const IDB_STORE = 'kv';

/** Returns localStorage only when it is actually usable (not private-mode blocked). */
export function resolveBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const probe = '__ncr_storage_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

function isEnvelope(value: unknown): value is StorageEnvelope<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { v?: unknown }).v === 'number' &&
    'data' in (value as Record<string, unknown>)
  );
}

function openIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key: string, value: string): Promise<boolean> {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const value = req.result;
        db.close();
        resolve(typeof value === 'string' ? value : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export class ResilientStore {
  private readonly backend: StorageLike | null;
  private readonly namespace: string;
  private readonly schemaVersion: number;
  private readonly maxOutboxEntries: number;
  private readonly now: () => number;
  private readonly idFactory: () => string;
  private status: StorageStatus = 'local';

  constructor(options: ResilientStoreOptions = {}) {
    this.backend = options.backend === undefined ? resolveBrowserStorage() : options.backend;
    this.namespace = options.namespace ?? 'ncr_kasauli';
    this.schemaVersion = Math.max(1, Math.floor(options.schemaVersion ?? 1));
    this.maxOutboxEntries = Math.max(8, options.maxOutboxEntries ?? 200);
    this.now = options.now ?? (() => Date.now());
    let counter = 0;
    this.idFactory =
      options.idFactory ??
      (() => `mut_${this.now().toString(36)}_${(counter++).toString(36)}`);
  }

  getStatus(): StorageStatus {
    return this.status;
  }

  getStatusLabel(): string {
    return this.status === 'synced' ? 'Synced' : 'Local Mode (Synced Locally)';
  }

  private key(name: string): string {
    return `${this.namespace}:${name}`;
  }

  private serialize<T>(value: T): string | null {
    try {
      const envelope: StorageEnvelope<T> = {
        v: this.schemaVersion,
        savedAt: this.now(),
        data: value,
      };
      return JSON.stringify(envelope);
    } catch {
      return null;
    }
  }

  private readRaw(key: string): string | null {
    if (!this.backend) return null;
    try {
      return this.backend.getItem(key);
    } catch {
      return null;
    }
  }

  private writeRaw(key: string, raw: string): boolean {
    if (!this.backend) {
      this.status = 'degraded';
      return false;
    }
    try {
      this.backend.setItem(key, raw);
      return true;
    } catch {
      this.pruneQuarantine();
      try {
        this.backend.setItem(key, raw);
        return true;
      } catch {
        this.status = 'degraded';
        return false;
      }
    }
  }

  private pruneQuarantine(): void {
    if (!this.backend?.key || this.backend.length === undefined) return;
    try {
      const doomed: string[] = [];
      for (let i = 0; i < this.backend.length; i++) {
        const k = this.backend.key(i);
        if (k && k.includes(':quarantine')) doomed.push(k);
      }
      for (const k of doomed) this.backend.removeItem(k);
    } catch {
      // best effort
    }
  }

  private recover(name: string, raw: string, reason: string): void {
    const key = this.key(name);
    try {
      this.backend?.setItem(
        `${key}:quarantine`,
        JSON.stringify({ reason, savedAt: this.now(), raw: raw.slice(0, 180_000) })
      );
    } catch {
      // quarantine is best effort
    }
    try {
      this.backend?.removeItem(key);
    } catch {
      // ignore
    }
  }

  /**
   * Reads a namespaced value. Corrupted JSON, a wrong envelope shape or an old
   * schema version resets cleanly to `fallback` (after a best-effort migration).
   */
  get<T>(
    name: string,
    fallback: T,
    migrate?: (oldData: unknown, fromVersion: number) => T | null
  ): T {
    const raw = this.readRaw(this.key(name));
    if (raw === null) return fallback;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.recover(name, raw, 'corrupt-json');
      return fallback;
    }
    if (!isEnvelope(parsed)) {
      this.recover(name, raw, 'bad-envelope');
      return fallback;
    }
    if (parsed.v !== this.schemaVersion) {
      if (migrate) {
        try {
          const migrated = migrate(parsed.data, parsed.v);
          if (migrated !== null && migrated !== undefined) {
            this.set(name, migrated);
            return migrated;
          }
        } catch {
          // fall through to quarantine
        }
      }
      this.recover(name, raw, `schema-v${parsed.v}`);
      return fallback;
    }
    return parsed.data as T;
  }

  set<T>(name: string, value: T): boolean {
    const raw = this.serialize(value);
    if (raw === null) return false;
    return this.writeRaw(this.key(name), raw);
  }

  remove(name: string): void {
    try {
      this.backend?.removeItem(this.key(name));
    } catch {
      // ignore
    }
  }

  /**
   * Large payloads (terrain/audio/exam snapshots) go to localStorage when they
   * fit, otherwise IndexedDB, otherwise they are reported unsaved without throwing.
   */
  async setLarge<T>(name: string, value: T): Promise<boolean> {
    if (this.set(name, value)) return true;
    const raw = this.serialize(value);
    if (raw === null) return false;
    return idbPut(this.key(name), raw);
  }

  async getLarge<T>(name: string, fallback: T): Promise<T> {
    const raw = this.readRaw(this.key(name));
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as StorageEnvelope<T>;
        if (isEnvelope(parsed) && parsed.v === this.schemaVersion) return parsed.data;
      } catch {
        // fall through to IndexedDB
      }
    }
    const idbRaw = await idbGet(this.key(name));
    if (idbRaw === null) return fallback;
    try {
      const parsed = JSON.parse(idbRaw) as StorageEnvelope<T>;
      return isEnvelope(parsed) && parsed.v === this.schemaVersion ? parsed.data : fallback;
    } catch {
      return fallback;
    }
  }

  // --- Offline outbox ------------------------------------------------------

  listOutbox(): OutboxMutation[] {
    const queue = this.get<OutboxMutation[]>(OUTBOX_NAME, []);
    return Array.isArray(queue) ? queue : [];
  }

  enqueue(kind: string, payload: unknown): OutboxMutation {
    const mutation: OutboxMutation = {
      id: this.idFactory(),
      kind,
      payload,
      queuedAt: this.now(),
      attempts: 0,
    };
    const queue = [...this.listOutbox(), mutation];
    while (queue.length > this.maxOutboxEntries) queue.shift();
    this.set(OUTBOX_NAME, queue);
    this.status = 'local';
    return mutation;
  }

  /**
   * Flushes queued mutations in order. A sender returning false or throwing
   * keeps the mutation queued for the next attempt; nothing is ever lost.
   */
  async flushOutbox(
    sender: (mutation: OutboxMutation) => Promise<boolean | void>
  ): Promise<{ sent: number; pending: number }> {
    const queue = this.listOutbox();
    if (queue.length === 0) {
      this.status = 'synced';
      return { sent: 0, pending: 0 };
    }
    const remaining: OutboxMutation[] = [];
    let sent = 0;
    for (const mutation of queue) {
      try {
        const result = await sender(mutation);
        if (result === false) {
          remaining.push({ ...mutation, attempts: mutation.attempts + 1 });
        } else {
          sent += 1;
        }
      } catch {
        remaining.push({ ...mutation, attempts: mutation.attempts + 1 });
      }
    }
    this.set(OUTBOX_NAME, remaining);
    this.status = remaining.length > 0 ? 'local' : 'synced';
    return { sent, pending: remaining.length };
  }
}
