/**
 * Offline-first expedition persistence.
 *
 * State is a delta-state CRDT: a last-writer-wins map of registers
 * (value, Lamport clock, actor). Merge is commutative, associative and
 * idempotent, so two mirrors written at different moments can always be
 * reconciled without losing an update:
 *
 *   merge(a, b)[k] = register with max (lamport, actor)
 *
 * Each mirror stores one self-describing envelope:
 *   { v: 1, checksum: sha256(canonicalJson(payload)), payload }
 * Writes go to IndexedDB (large, durable) and localStorage (fast, small)
 * independently. A tab crash can leave the two mirrors at different
 * generations, but never a half-written value: each storage write is atomic
 * per key, and the CRDT merge on load recovers every field. A mirror whose
 * checksum fails is quarantined and the other mirror is used.
 */

import { sha256Hex } from '../sim/telemetryProof';
import { resolveBrowserStorage, type StorageLike } from './resilientStorage';

export interface Register {
  value: unknown;
  lamport: number;
  actor: string;
}

export interface ExpeditionSnapshot {
  /** Origin actor of the last local mutation (metadata, not part of the CRDT value). */
  actor: string;
  /** Lamport clock: strictly increases on every local mutation. */
  clock: number;
  fields: Record<string, Register>;
}

export interface ExpeditionDelta {
  actor: string;
  clock: number;
  changes: Record<string, Register>;
}

export interface ExpeditionEnvelope {
  v: 1;
  checksum: string;
  payload: ExpeditionSnapshot;
}

const ENVELOPE_VERSION = 1;
export const EXPEDITION_STORAGE_KEY = 'ncr_expedition_crdt_v1';

export function createExpeditionSnapshot(actor = 'driver'): ExpeditionSnapshot {
  return { actor, clock: 0, fields: {} };
}

/** Deterministic JSON with sorted object keys, for stable checksums. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** LWW register merge: higher Lamport clock wins, then higher actor id. */
export function mergeRegisters(a: Register, b: Register): Register {
  if (a.lamport !== b.lamport) return a.lamport > b.lamport ? a : b;
  if (a.actor !== b.actor) return a.actor > b.actor ? a : b;
  return a;
}

/** CRDT join of two snapshots; actor metadata stays local to the first. */
export function mergeSnapshots(a: ExpeditionSnapshot, b: ExpeditionSnapshot): ExpeditionSnapshot {
  const fields: Record<string, Register> = { ...a.fields };
  for (const [key, register] of Object.entries(b.fields)) {
    fields[key] = fields[key] ? mergeRegisters(fields[key], register) : register;
  }
  return { actor: a.actor, clock: Math.max(a.clock, b.clock), fields };
}

export function applyDelta(snapshot: ExpeditionSnapshot, delta: ExpeditionDelta): ExpeditionSnapshot {
  const fields: Record<string, Register> = { ...snapshot.fields };
  for (const [key, register] of Object.entries(delta.changes)) {
    fields[key] = fields[key] ? mergeRegisters(fields[key], register) : register;
  }
  return { actor: snapshot.actor, clock: Math.max(snapshot.clock, delta.clock), fields };
}

/** Visible values: registers with a null value are tombstones for deletions. */
export function materialize(snapshot: ExpeditionSnapshot): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, register] of Object.entries(snapshot.fields)) {
    if (register.value !== null && register.value !== undefined) out[key] = register.value;
  }
  return out;
}

/**
 * Compact delta encoding, short keys: {a: actor, c: clock, d: {key: [value, lamport]}}.
 * The per-field actor is elided when it equals the delta actor.
 */
export function encodeDelta(delta: ExpeditionDelta): string {
  const changes: Record<string, [unknown, number, string?]> = {};
  for (const [key, register] of Object.entries(delta.changes)) {
    changes[key] =
      register.actor === delta.actor
        ? [register.value, register.lamport]
        : [register.value, register.lamport, register.actor];
  }
  return JSON.stringify({ a: delta.actor, c: delta.clock, d: changes });
}

export function decodeDelta(raw: string): ExpeditionDelta | null {
  try {
    const parsed = JSON.parse(raw) as {
      a?: unknown;
      c?: unknown;
      d?: Record<string, unknown>;
    };
    if (typeof parsed.a !== 'string' || typeof parsed.c !== 'number' || !parsed.d) return null;
    const changes: Record<string, Register> = {};
    for (const [key, tuple] of Object.entries(parsed.d)) {
      if (!Array.isArray(tuple) || tuple.length < 2) continue;
      const [value, lamport, actor] = tuple as [unknown, unknown, unknown];
      if (typeof lamport !== 'number') continue;
      changes[key] = {
        value,
        lamport,
        actor: typeof actor === 'string' ? actor : parsed.a,
      };
    }
    return { actor: parsed.a, clock: parsed.c, changes };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Async storage mirrors
// ---------------------------------------------------------------------------

export interface AsyncKeyValueStorage {
  readonly name: string;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function createMemoryStorage(name = 'memory', seed?: Record<string, string>): AsyncKeyValueStorage {
  const map = new Map<string, string>(Object.entries(seed ?? {}));
  return {
    name,
    async getItem(key) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async removeItem(key) {
      map.delete(key);
    },
  };
}

export function createLocalStorageMirror(storage: StorageLike, name = 'localStorage'): AsyncKeyValueStorage {
  return {
    name,
    async getItem(key) {
      try {
        return storage.getItem(key);
      } catch {
        return null;
      }
    },
    async setItem(key, value) {
      storage.setItem(key, value);
    },
    async removeItem(key) {
      storage.removeItem(key);
    },
  };
}

const IDB_NAME = 'ncr_expedition_store';
const IDB_STORE = 'expedition';

function openExpeditionDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(IDB_STORE)) {
          request.result.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function createIndexedDbMirror(name = 'indexedDB'): AsyncKeyValueStorage {
  return {
    name,
    async getItem(key) {
      const db = await openExpeditionDb();
      if (!db) return null;
      return new Promise<string | null>((resolve) => {
        try {
          const request = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
          request.onsuccess = () => {
            db.close();
            resolve(typeof request.result === 'string' ? request.result : null);
          };
          request.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      });
    },
    async setItem(key, value) {
      const db = await openExpeditionDb();
      if (!db) throw new Error('IndexedDB unavailable');
      await new Promise<void>((resolve, reject) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(value, key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error ?? new Error('IndexedDB write failed'));
          };
        } catch (error) {
          db.close();
          reject(error);
        }
      });
    },
    async removeItem(key) {
      const db = await openExpeditionDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Envelope validation
// ---------------------------------------------------------------------------

export function sealExpeditionEnvelope(snapshot: ExpeditionSnapshot): ExpeditionEnvelope {
  const payload: ExpeditionSnapshot = {
    actor: snapshot.actor,
    clock: snapshot.clock,
    fields: snapshot.fields,
  };
  return {
    v: ENVELOPE_VERSION,
    checksum: sha256Hex(canonicalJson(payload)),
    payload,
  };
}

export function openExpeditionEnvelope(raw: string | null): ExpeditionSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ExpeditionEnvelope>;
    if (parsed.v !== ENVELOPE_VERSION || typeof parsed.checksum !== 'string' || !parsed.payload) {
      return null;
    }
    const payload = parsed.payload as ExpeditionSnapshot;
    if (typeof payload.clock !== 'number' || typeof payload.fields !== 'object' || payload.fields === null) {
      return null;
    }
    const fields: Record<string, Register> = {};
    for (const [key, register] of Object.entries(payload.fields)) {
      if (
        register &&
        typeof register === 'object' &&
        typeof (register as Register).lamport === 'number' &&
        typeof (register as Register).actor === 'string'
      ) {
        fields[key] = register as Register;
      }
    }
    const clean: ExpeditionSnapshot = {
      actor: typeof payload.actor === 'string' ? payload.actor : 'driver',
      clock: payload.clock,
      fields,
    };
    if (sha256Hex(canonicalJson(clean)) !== parsed.checksum) return null;
    return clean;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export interface ExpeditionStoreOptions {
  primary: AsyncKeyValueStorage;
  mirror?: AsyncKeyValueStorage | null;
  key?: string;
  actor?: string;
  clock?: () => number;
}

export interface ExpeditionSaveResult {
  persisted: boolean;
  primaryOk: boolean;
  mirrorOk: boolean;
  checksum: string;
  deltaBytes: number;
  delta: ExpeditionDelta;
}

export class ExpeditionStore {
  readonly key: string;
  private snapshot: ExpeditionSnapshot;
  private readonly primary: AsyncKeyValueStorage;
  private readonly mirror: AsyncKeyValueStorage | null;
  private readonly now: () => number;

  private constructor(options: ExpeditionStoreOptions) {
    this.primary = options.primary;
    this.mirror = options.mirror ?? null;
    this.key = options.key ?? EXPEDITION_STORAGE_KEY;
    this.snapshot = createExpeditionSnapshot(options.actor ?? 'driver');
    this.now = options.clock ?? (() => Date.now());
  }

  /** Loads and merges both mirrors; corrupted generations are skipped. */
  static async open(options: ExpeditionStoreOptions): Promise<ExpeditionStore> {
    const store = new ExpeditionStore(options);
    await store.reload();
    return store;
  }

  get state(): ExpeditionSnapshot {
    return this.snapshot;
  }

  get values(): Record<string, unknown> {
    return materialize(this.snapshot);
  }

  async reload(): Promise<ExpeditionSnapshot> {
    const [primaryRaw, mirrorRaw] = await Promise.all([
      this.primary.getItem(this.key).catch(() => null),
      this.mirror ? this.mirror.getItem(this.key).catch(() => null) : Promise.resolve(null),
    ]);
    const primary = openExpeditionEnvelope(primaryRaw);
    const mirror = openExpeditionEnvelope(mirrorRaw);
    let merged = this.snapshot;
    if (primary) merged = mergeSnapshots(merged, primary);
    if (mirror) merged = mergeSnapshots(merged, mirror);
    this.snapshot = merged;
    return merged;
  }

  /**
   * Applies `changes` as a new Lamport generation and writes the sealed
   * snapshot to both mirrors. Success requires only one mirror to accept the
   * write: the other is reconciled by the CRDT merge on the next load.
   */
  async save(changes: Record<string, unknown>): Promise<ExpeditionSaveResult> {
    const entries = Object.entries(changes);
    if (entries.length === 0) {
      const envelope = sealExpeditionEnvelope(this.snapshot);
      return {
        persisted: true,
        primaryOk: true,
        mirrorOk: true,
        checksum: envelope.checksum,
        deltaBytes: 0,
        delta: { actor: this.snapshot.actor, clock: this.snapshot.clock, changes: {} },
      };
    }
    const lamport = Math.max(this.snapshot.clock, this.now()) + 1;
    const changesMap: Record<string, Register> = {};
    for (const [key, value] of entries) {
      changesMap[key] = { value, lamport, actor: this.snapshot.actor };
    }
    const delta: ExpeditionDelta = { actor: this.snapshot.actor, clock: lamport, changes: changesMap };
    this.snapshot = applyDelta(this.snapshot, delta);
    const envelope = sealExpeditionEnvelope(this.snapshot);
    const raw = JSON.stringify(envelope);

    const writes = await Promise.allSettled([
      this.primary.setItem(this.key, raw),
      this.mirror ? this.mirror.setItem(this.key, raw) : Promise.reject(new Error('no mirror')),
    ]);
    const primaryOk = writes[0].status === 'fulfilled';
    const mirrorOk = writes[1].status === 'fulfilled';
    return {
      persisted: primaryOk || mirrorOk,
      primaryOk,
      mirrorOk,
      checksum: envelope.checksum,
      deltaBytes: encodeDelta(delta).length,
      delta,
    };
  }

  /** Merges a delta received from another device/session and returns whether it changed anything. */
  mergeRemote(delta: ExpeditionDelta): boolean {
    const before = canonicalJson(this.snapshot.fields);
    this.snapshot = applyDelta(this.snapshot, delta);
    return canonicalJson(this.snapshot.fields) !== before;
  }
}

/** Browser factory: IndexedDB primary, localStorage mirror when permitted. */
export async function createExpeditionStore(
  options: Partial<ExpeditionStoreOptions> = {}
): Promise<ExpeditionStore> {
  const local = resolveBrowserStorage();
  return ExpeditionStore.open({
    primary: options.primary ?? createIndexedDbMirror(),
    mirror: options.mirror ?? (local ? createLocalStorageMirror(local) : null),
    key: options.key,
    actor: options.actor,
    clock: options.clock,
  });
}
