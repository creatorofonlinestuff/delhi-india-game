/**
 * Offline-first expedition persistence: a delta-state CRDT mirrored to both
 * localStorage and IndexedDB.
 *
 * CRDT: a last-writer-wins element map keyed by string. Every write carries a
 * hybrid logical clock (HLC) [wallMs, counter, replica]; the maximum HLC wins
 * and tombstones win exact ties. Merge is commutative, associative and
 * idempotent, so two devices (or two browser tabs) that edit the same journey
 * offline converge to the same state without a server.
 *
 * Mirrors: localStorage is the synchronous fast path, IndexedDB the durable
 * one. Load reads both, merges them, quarantines corrupt payloads and rewrites
 * whichever mirror was stale. Commit writes both and reports each outcome, so a
 * quota error or private-mode restriction degrades instead of crashing.
 */

export interface Hlc {
  wallMs: number;
  counter: number;
  replica: string;
}

export interface CrdtEntry {
  key: string;
  value: unknown;
  hlc: Hlc;
  deleted: boolean;
}

export interface ExpeditionSnapshot {
  schema: 1;
  replica: string;
  savedAtIso: string;
  clock: Hlc;
  entries: CrdtEntry[];
}

export interface ExpeditionDelta {
  schema: 1;
  replica: string;
  sequence: number;
  entries: CrdtEntry[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface AsyncKeyValueMirror {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove?(key: string): Promise<void>;
}

export function compareHlc(a: Hlc, b: Hlc): number {
  if (a.wallMs !== b.wallMs) return a.wallMs - b.wallMs;
  if (a.counter !== b.counter) return a.counter - b.counter;
  return a.replica < b.replica ? -1 : a.replica > b.replica ? 1 : 0;
}

/** Stable JSON stringify (sorted object keys) used for canonical snapshots. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

function isHlc(value: unknown): value is Hlc {
  if (!value || typeof value !== 'object') return false;
  const hlc = value as Partial<Hlc>;
  return (
    typeof hlc.wallMs === 'number' &&
    Number.isFinite(hlc.wallMs) &&
    typeof hlc.counter === 'number' &&
    Number.isFinite(hlc.counter) &&
    typeof hlc.replica === 'string' &&
    hlc.replica.length > 0
  );
}

function isEntry(value: unknown): value is CrdtEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<CrdtEntry>;
  return (
    typeof entry.key === 'string' &&
    entry.key.length > 0 &&
    typeof entry.deleted === 'boolean' &&
    isHlc(entry.hlc)
  );
}

export function parseSnapshot(raw: string | null): ExpeditionSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ExpeditionSnapshot>;
    if (parsed.schema !== 1 || typeof parsed.replica !== 'string' || !Array.isArray(parsed.entries)) return null;
    if (!parsed.entries.every(isEntry)) return null;
    const clock = isHlc(parsed.clock)
      ? parsed.clock
      : parsed.entries.reduce<Hlc>(
          (best, entry) => (compareHlc(entry.hlc, best) > 0 ? entry.hlc : best),
          { wallMs: 0, counter: 0, replica: parsed.replica }
        );
    return {
      schema: 1,
      replica: parsed.replica,
      savedAtIso: typeof parsed.savedAtIso === 'string' ? parsed.savedAtIso : new Date(0).toISOString(),
      clock,
      entries: parsed.entries,
    };
  } catch {
    return null;
  }
}

export function parseDelta(raw: string | null): ExpeditionDelta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ExpeditionDelta>;
    if (parsed.schema !== 1 || typeof parsed.replica !== 'string' || !Array.isArray(parsed.entries)) return null;
    if (!parsed.entries.every(isEntry)) return null;
    return {
      schema: 1,
      replica: parsed.replica,
      sequence: typeof parsed.sequence === 'number' ? parsed.sequence : 0,
      entries: parsed.entries,
    };
  } catch {
    return null;
  }
}

function winner(a: CrdtEntry, b: CrdtEntry): CrdtEntry {
  const cmp = compareHlc(a.hlc, b.hlc);
  if (cmp > 0) return a;
  if (cmp < 0) return b;
  // Exact HLC tie: a tombstone always wins so deletion is never resurrected.
  return a.deleted ? a : b;
}

/**
 * Last-writer-wins element map with HLC timestamps and tombstoned deletes.
 */
export class ExpeditionCrdt {
  readonly replicaId: string;
  private readonly clock: () => number;
  private lastHlc: Hlc;
  private readonly map = new Map<string, CrdtEntry>();
  private sequence = 0;
  private readonly appliedDeltas = new Map<string, number>();

  constructor(replicaId: string, clock: () => number = () => Date.now()) {
    this.replicaId = replicaId;
    this.clock = clock;
    this.lastHlc = { wallMs: -1, counter: 0, replica: replicaId };
  }

  private tick(): Hlc {
    const wall = this.clock();
    if (wall > this.lastHlc.wallMs) {
      this.lastHlc = { wallMs: wall, counter: 0, replica: this.replicaId };
    } else {
      this.lastHlc = {
        wallMs: this.lastHlc.wallMs,
        counter: this.lastHlc.counter + 1,
        replica: this.replicaId,
      };
    }
    return { ...this.lastHlc };
  }

  private observe(hlc: Hlc): void {
    if (compareHlc(hlc, this.lastHlc) > 0) {
      this.lastHlc = { wallMs: hlc.wallMs, counter: hlc.counter, replica: this.replicaId };
    }
  }

  set(key: string, value: unknown): ExpeditionDelta {
    const entry: CrdtEntry = { key, value, hlc: this.tick(), deleted: false };
    this.map.set(key, entry);
    return this.deltaFor([entry]);
  }

  delete(key: string): ExpeditionDelta {
    const entry: CrdtEntry = { key, value: null, hlc: this.tick(), deleted: true };
    this.map.set(key, entry);
    return this.deltaFor([entry]);
  }

  private deltaFor(entries: CrdtEntry[]): ExpeditionDelta {
    this.sequence += 1;
    return { schema: 1, replica: this.replicaId, sequence: this.sequence, entries };
  }

  /** Merges a snapshot or delta; returns how many entries actually changed. */
  merge(source: ExpeditionSnapshot | ExpeditionDelta): { applied: number; ignored: number } {
    let applied = 0;
    let ignored = 0;
    for (const incoming of source.entries) {
      this.observe(incoming.hlc);
      const existing = this.map.get(incoming.key);
      if (!existing) {
        this.map.set(incoming.key, incoming);
        applied += 1;
        continue;
      }
      const best = winner(existing, incoming);
      if (best === existing) {
        ignored += 1;
      } else {
        this.map.set(incoming.key, best);
        applied += 1;
      }
    }
    if ('sequence' in source) {
      const previous = this.appliedDeltas.get(source.replica) ?? 0;
      this.appliedDeltas.set(source.replica, Math.max(previous, source.sequence));
    }
    return { applied, ignored };
  }

  get(key: string): unknown {
    const entry = this.map.get(key);
    return entry && !entry.deleted ? entry.value : undefined;
  }

  has(key: string): boolean {
    const entry = this.map.get(key);
    return Boolean(entry && !entry.deleted);
  }

  get size(): number {
    let count = 0;
    for (const entry of this.map.values()) if (!entry.deleted) count += 1;
    return count;
  }

  entries(): CrdtEntry[] {
    return [...this.map.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  liveValues(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const entry of this.entries()) if (!entry.deleted) out[entry.key] = entry.value;
    return out;
  }

  snapshot(): ExpeditionSnapshot {
    const entries = this.entries();
    const clock = entries.reduce<Hlc>(
      (best, entry) => (compareHlc(entry.hlc, best) > 0 ? entry.hlc : best),
      { ...this.lastHlc }
    );
    return {
      schema: 1,
      replica: this.replicaId,
      savedAtIso: new Date(this.clock()).toISOString(),
      clock,
      entries,
    };
  }

  static fromSnapshot(snapshot: ExpeditionSnapshot, clock?: () => number): ExpeditionCrdt {
    const crdt = new ExpeditionCrdt(snapshot.replica, clock);
    crdt.merge(snapshot);
    return crdt;
  }

  versionVector(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [replica, sequence] of this.appliedDeltas) out[replica] = sequence;
    return out;
  }
}

// ---------------------------------------------------------------------------
// Persistence mirrors
// ---------------------------------------------------------------------------

/** localStorage handle, or null in Node / privacy-restricted contexts. */
export function getLocalStorageMirror(): StorageLike | null {
  try {
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

/**
 * IndexedDB key-value mirror. Returns null when IndexedDB is unavailable, so
 * the store transparently runs on the localStorage mirror alone.
 */
export function createIndexedDbMirror(options: { dbName?: string; storeName?: string } = {}): AsyncKeyValueMirror | null {
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!idb) return null;
  const dbName = options.dbName ?? 'indian-road-trip-expedition';
  const storeName = options.storeName ?? 'kv';
  let dbPromise: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = idb.open(dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      request.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
    return dbPromise;
  };
  const run = async <T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    });
  };
  return {
    async get(key) {
      const result = await run<string | undefined>('readonly', (store) => store.get(key));
      return typeof result === 'string' ? result : null;
    },
    async set(key, value) {
      await run('readwrite', (store) => store.put(value, key));
    },
    async remove(key) {
      await run('readwrite', (store) => store.delete(key));
    },
  };
}

export interface ExpeditionStoreOptions {
  namespace?: string;
  replicaId?: string;
  localStorage?: StorageLike | null;
  indexedDb?: AsyncKeyValueMirror | null;
  clock?: () => number;
}

export interface ExpeditionLoadResult {
  snapshot: ExpeditionSnapshot | null;
  source: 'localStorage' | 'indexedDb' | 'merged' | 'none';
  healed: string[];
  quarantined: string[];
}

export interface ExpeditionCommitResult {
  snapshot: ExpeditionSnapshot;
  delta: ExpeditionDelta | null;
  wroteLocalStorage: boolean;
  wroteIndexedDb: boolean;
}

export const EXPEDITION_SCHEMA = 1;

/**
 * Dual-mirror expedition store. All methods are offline; no network is ever
 * touched.
 */
export class ExpeditionStore {
  readonly namespace: string;
  readonly key: string;
  private readonly local: StorageLike | null;
  private readonly idb: AsyncKeyValueMirror | null;
  private readonly clock: () => number;
  private crdt: ExpeditionCrdt;
  private readonly listeners = new Set<(snapshot: ExpeditionSnapshot) => void>();
  private readonly pendingDeltas: ExpeditionDelta[] = [];
  private sequence = 0;

  constructor(options: ExpeditionStoreOptions = {}) {
    this.namespace = options.namespace ?? 'ncr_expedition';
    this.key = `${this.namespace}:expedition:v${EXPEDITION_SCHEMA}`;
    this.local = options.localStorage === undefined ? getLocalStorageMirror() : options.localStorage;
    this.idb = options.indexedDb === undefined ? createIndexedDbMirror({ dbName: `${this.namespace}-db` }) : options.indexedDb;
    this.clock = options.clock ?? (() => Date.now());
    const replicaId =
      options.replicaId ??
      `replica-${Math.floor(this.clock()).toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.crdt = new ExpeditionCrdt(replicaId, this.clock);
  }

  get state(): ExpeditionCrdt {
    return this.crdt;
  }

  get mirrors(): { localStorage: boolean; indexedDb: boolean } {
    return { localStorage: Boolean(this.local), indexedDb: Boolean(this.idb) };
  }

  subscribe(listener: (snapshot: ExpeditionSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(snapshot: ExpeditionSnapshot): void {
    for (const listener of this.listeners) listener(snapshot);
  }

  private readLocal(): string | null {
    try {
      return this.local?.getItem(this.key) ?? null;
    } catch {
      return null;
    }
  }

  private async readIdb(): Promise<string | null> {
    if (!this.idb) return null;
    try {
      return await this.idb.get(this.key);
    } catch {
      return null;
    }
  }

  private writeLocal(raw: string): boolean {
    if (!this.local) return false;
    try {
      this.local.setItem(this.key, raw);
      return true;
    } catch {
      return false;
    }
  }

  private async writeIdb(raw: string): Promise<boolean> {
    if (!this.idb) return false;
    try {
      await this.idb.set(this.key, raw);
      return true;
    } catch {
      return false;
    }
  }

  private quarantineLocal(raw: string): string | null {
    if (!this.local) return null;
    const quarantineKey = `${this.key}:corrupt:${this.clock()}`;
    try {
      this.local.setItem(quarantineKey, raw);
      this.local.removeItem?.(this.key);
      return quarantineKey;
    } catch {
      return null;
    }
  }

  private async quarantineIdb(raw: string): Promise<string | null> {
    if (!this.idb) return null;
    const quarantineKey = `${this.key}:corrupt:${this.clock()}`;
    try {
      await this.idb.set(quarantineKey, raw);
      await this.idb.remove?.(this.key);
      return quarantineKey;
    } catch {
      return null;
    }
  }

  /**
   * Reads both mirrors, merges valid snapshots, quarantines corrupt payloads and
   * heals any stale mirror. Never throws.
   */
  async load(): Promise<ExpeditionLoadResult> {
    const healed: string[] = [];
    const quarantined: string[] = [];
    const localRaw = this.readLocal();
    const idbRaw = await this.readIdb();
    const localSnapshot = parseSnapshot(localRaw);
    const idbSnapshot = parseSnapshot(idbRaw);
    if (localRaw && !localSnapshot) {
      const q = this.quarantineLocal(localRaw);
      if (q) quarantined.push(q);
    }
    if (idbRaw && !idbSnapshot) {
      const q = await this.quarantineIdb(idbRaw);
      if (q) quarantined.push(q);
    }

    const sources = [localSnapshot, idbSnapshot].filter((s): s is ExpeditionSnapshot => Boolean(s));
    if (sources.length === 0) {
      return { snapshot: null, source: 'none', healed, quarantined };
    }
    const merged = new ExpeditionCrdt(this.crdt.replicaId, this.clock);
    for (const source of sources) merged.merge(source);
    this.crdt = merged;
    const snapshot = merged.snapshot();
    const raw = JSON.stringify(snapshot);

    const localNeedsHeal =
      Boolean(this.local) &&
      (!localSnapshot || stableStringify(localSnapshot.entries) !== stableStringify(snapshot.entries));
    if (localNeedsHeal && this.writeLocal(raw)) healed.push('localStorage');
    const idbNeedsHeal =
      Boolean(this.idb) &&
      (!idbSnapshot || stableStringify(idbSnapshot.entries) !== stableStringify(snapshot.entries));
    if (idbNeedsHeal && (await this.writeIdb(raw))) healed.push('indexedDb');

    const source: ExpeditionLoadResult['source'] =
      localSnapshot && idbSnapshot ? 'merged' : localSnapshot ? 'localStorage' : 'indexedDb';
    this.emit(snapshot);
    return { snapshot, source, healed, quarantined };
  }

  /**
   * Applies a mutation, then mirrors the new snapshot to localStorage (sync)
   * and IndexedDB (async). A dead mirror is reported, never thrown.
   */
  async commit(mutator: (crdt: ExpeditionCrdt) => void): Promise<ExpeditionCommitResult> {
    const before = new Map(this.crdt.entries().map((entry) => [entry.key, entry]));
    mutator(this.crdt);
    const changed: CrdtEntry[] = [];
    for (const entry of this.crdt.entries()) {
      const previous = before.get(entry.key);
      if (
        !previous ||
        compareHlc(entry.hlc, previous.hlc) > 0 ||
        entry.deleted !== previous.deleted ||
        stableStringify(entry.value) !== stableStringify(previous.value)
      ) {
        changed.push(entry);
      }
    }
    let delta: ExpeditionDelta | null = null;
    if (changed.length > 0) {
      this.sequence += 1;
      delta = { schema: 1, replica: this.crdt.replicaId, sequence: this.sequence, entries: changed };
      this.pendingDeltas.push(delta);
    }
    const snapshot = this.crdt.snapshot();
    const raw = JSON.stringify(snapshot);
    const wroteLocalStorage = this.writeLocal(raw);
    const wroteIndexedDb = await this.writeIdb(raw);
    this.emit(snapshot);
    return { snapshot, delta, wroteLocalStorage, wroteIndexedDb };
  }

  /** Merges a remote delta and mirrors the result. */
  async importDelta(delta: ExpeditionDelta): Promise<{ applied: number; ignored: number; snapshot: ExpeditionSnapshot }> {
    const result = this.crdt.merge(delta);
    const snapshot = this.crdt.snapshot();
    const raw = JSON.stringify(snapshot);
    this.writeLocal(raw);
    await this.writeIdb(raw);
    this.emit(snapshot);
    return { ...result, snapshot };
  }

  /** Combined unacknowledged delta for another replica, or null. */
  exportDelta(): ExpeditionDelta | null {
    if (this.pendingDeltas.length === 0) return null;
    const map = new Map<string, CrdtEntry>();
    for (const delta of this.pendingDeltas) {
      for (const entry of delta.entries) {
        const existing = map.get(entry.key);
        map.set(entry.key, existing ? winner(existing, entry) : entry);
      }
    }
    return {
      schema: 1,
      replica: this.crdt.replicaId,
      sequence: Math.max(...this.pendingDeltas.map((d) => d.sequence)),
      entries: [...map.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
    };
  }

  /** Drops deltas up to and including `sequence` once a peer has acknowledged them. */
  acknowledge(sequence: number): number {
    const before = this.pendingDeltas.length;
    for (let i = this.pendingDeltas.length - 1; i >= 0; i--) {
      if (this.pendingDeltas[i].sequence <= sequence) this.pendingDeltas.splice(i, 1);
    }
    return before - this.pendingDeltas.length;
  }

  /** Forces any queued mirror work to settle (writes are awaited eagerly today). */
  async flush(): Promise<void> {
    await Promise.resolve();
  }
}
