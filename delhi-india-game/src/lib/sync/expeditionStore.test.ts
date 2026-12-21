import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compareHlc,
  createIndexedDbMirror,
  ExpeditionCrdt,
  ExpeditionStore,
  parseDelta,
  parseSnapshot,
  stableStringify,
  type AsyncKeyValueMirror,
  type ExpeditionSnapshot,
  type StorageLike,
} from './expeditionStore';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  failWrites = false;
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class MemoryMirror implements AsyncKeyValueMirror {
  readonly map = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
  async remove(key: string): Promise<void> {
    this.map.delete(key);
  }
}

function tickingClock(start = 1000): () => number {
  let now = start;
  return () => now++;
}

describe('expedition dual-mirror Delta-CRDT store', () => {
  it('orders hybrid logical clocks by wall, counter then replica', () => {
    const base = { wallMs: 10, counter: 0, replica: 'a' };
    assert.ok(compareHlc({ ...base, wallMs: 11 }, base) > 0);
    assert.ok(compareHlc({ ...base, counter: 1 }, base) > 0);
    assert.ok(compareHlc({ ...base, replica: 'b' }, base) > 0);
    assert.equal(compareHlc(base, { ...base }), 0);
  });

  it('canonicalises JSON with sorted keys', () => {
    assert.equal(stableStringify({ b: 1, a: [2, { d: 3, c: 4 }] }), '{"a":[2,{"c":4,"d":3}],"b":1}');
  });

  it('keeps the last writer per key and never resurrects a tombstone', () => {
    const crdt = new ExpeditionCrdt('A', tickingClock());
    const setDelta = crdt.set('journey', { km: 10 });
    const deleteDelta = crdt.delete('journey');
    assert.equal(crdt.get('journey'), undefined);
    assert.equal(crdt.has('journey'), false);
    const stale = new ExpeditionCrdt('B', tickingClock(1));
    stale.merge(setDelta);
    stale.merge(deleteDelta);
    assert.equal(stale.get('journey'), undefined);
    stale.merge(setDelta);
    assert.equal(stale.get('journey'), undefined);
    assert.equal(stale.size, 0);
  });

  it('merges commutatively and idempotently', () => {
    const a = new ExpeditionCrdt('A', () => 10);
    const da = a.set('x', 'a');
    const b = new ExpeditionCrdt('B', () => 20);
    const db = b.set('x', 'b');
    const m1 = new ExpeditionCrdt('M', () => 30);
    m1.merge(da);
    m1.merge(db);
    const m2 = new ExpeditionCrdt('N', () => 30);
    m2.merge(db);
    m2.merge(da);
    assert.deepEqual(m1.liveValues(), m2.liveValues());
    assert.equal(m1.get('x'), 'b');
    const secondMerge = m1.merge(db);
    assert.equal(secondMerge.applied, 0);
    assert.equal(secondMerge.ignored, 1);
  });

  it('round-trips snapshots and rejects corrupt payloads', () => {
    const crdt = new ExpeditionCrdt('A', tickingClock());
    crdt.set('a', 1);
    crdt.set('b', [1, 2, 3]);
    crdt.delete('c');
    const raw = JSON.stringify(crdt.snapshot());
    const parsed = parseSnapshot(raw);
    assert.ok(parsed);
    const restored = ExpeditionCrdt.fromSnapshot(parsed, tickingClock());
    assert.deepEqual(restored.liveValues(), crdt.liveValues());
    assert.equal(parseSnapshot('{not json'), null);
    assert.equal(parseSnapshot(JSON.stringify({ schema: 2 })), null);
    assert.equal(parseSnapshot(null), null);
    assert.equal(parseDelta('nope'), null);
    assert.equal(parseDelta(JSON.stringify({ schema: 1, replica: 'x', sequence: 1, entries: [] }))?.sequence, 1);
  });

  it('writes both mirrors and reloads the same journey', async () => {
    const local = new MemoryStorage();
    const idb = new MemoryMirror();
    const store = new ExpeditionStore({
      localStorage: local,
      indexedDb: idb,
      replicaId: 'A',
      clock: tickingClock(),
    });
    const committed = await store.commit((crdt) => {
      crdt.set('journey', { segment: 'nh5', km: 128 });
      crdt.set('fuel', 42);
    });
    assert.equal(committed.wroteLocalStorage, true);
    assert.equal(committed.wroteIndexedDb, true);
    assert.ok(committed.delta);
    assert.equal(local.map.size, 1);
    assert.equal(idb.map.size, 1);

    const reloaded = new ExpeditionStore({
      localStorage: local,
      indexedDb: idb,
      replicaId: 'A2',
      clock: tickingClock(5000),
    });
    const loaded = await reloaded.load();
    assert.ok(loaded.snapshot);
    assert.equal(loaded.source, 'merged');
    assert.deepEqual(reloaded.state.liveValues(), { fuel: 42, journey: { segment: 'nh5', km: 128 } });
  });

  it('heals a stale localStorage mirror from IndexedDB', async () => {
    const local = new MemoryStorage();
    const idb = new MemoryMirror();
    const store = new ExpeditionStore({ localStorage: local, indexedDb: idb, replicaId: 'A', clock: tickingClock() });
    await store.commit((crdt) => crdt.set('km', 100));
    const staleLocal = local.getItem(store.key);
    assert.ok(staleLocal);

    const newer = new ExpeditionCrdt('B', () => 99_999);
    newer.set('km', 250);
    await idb.set(store.key, JSON.stringify(newer.snapshot()));

    const reader = new ExpeditionStore({ localStorage: local, indexedDb: idb, replicaId: 'C', clock: tickingClock(100_000) });
    const loaded = await reader.load();
    assert.equal(loaded.source, 'merged');
    assert.equal(reader.state.get('km'), 250);
    assert.ok(loaded.healed.includes('localStorage'));
    assert.ok(local.getItem(store.key)?.includes('250'));
  });

  it('quarantines a corrupt mirror and keeps the valid one', async () => {
    const local = new MemoryStorage();
    const idb = new MemoryMirror();
    const good = new ExpeditionCrdt('B', tickingClock());
    good.set('km', 77);
    const store = new ExpeditionStore({ localStorage: local, indexedDb: idb, replicaId: 'A', clock: tickingClock(50_000) });
    local.setItem(store.key, '{corrupt');
    await idb.set(store.key, JSON.stringify(good.snapshot()));
    const loaded = await store.load();
    assert.equal(loaded.source, 'indexedDb');
    assert.equal(store.state.get('km'), 77);
    assert.equal(loaded.quarantined.length, 1);
    assert.ok(local.getItem(loaded.quarantined[0])?.includes('corrupt'));
    assert.ok(loaded.healed.includes('localStorage'));
  });

  it('survives a localStorage quota failure and still persists to IndexedDB', async () => {
    const local = new MemoryStorage();
    local.failWrites = true;
    const idb = new MemoryMirror();
    const store = new ExpeditionStore({ localStorage: local, indexedDb: idb, replicaId: 'A', clock: tickingClock() });
    const result = await store.commit((crdt) => crdt.set('km', 12));
    assert.equal(result.wroteLocalStorage, false);
    assert.equal(result.wroteIndexedDb, true);
    assert.equal(idb.map.size, 1);
  });

  it('runs on localStorage alone when IndexedDB is unavailable', async () => {
    const local = new MemoryStorage();
    const store = new ExpeditionStore({ localStorage: local, indexedDb: null, replicaId: 'A', clock: tickingClock() });
    const result = await store.commit((crdt) => crdt.set('km', 3));
    assert.equal(result.wroteLocalStorage, true);
    assert.equal(result.wroteIndexedDb, false);
    const reader = new ExpeditionStore({ localStorage: local, indexedDb: null, replicaId: 'B', clock: tickingClock(100) });
    const loaded = await reader.load();
    assert.equal(loaded.source, 'localStorage');
    assert.equal(reader.state.get('km'), 3);
  });

  it('converges two offline replicas by exchanging deltas', async () => {
    const mirrorsA = { local: new MemoryStorage(), idb: new MemoryMirror() };
    const mirrorsB = { local: new MemoryStorage(), idb: new MemoryMirror() };
    const a = new ExpeditionStore({ localStorage: mirrorsA.local, indexedDb: mirrorsA.idb, replicaId: 'A', clock: tickingClock(100) });
    const b = new ExpeditionStore({ localStorage: mirrorsB.local, indexedDb: mirrorsB.idb, replicaId: 'B', clock: tickingClock(200) });
    await a.commit((crdt) => {
      crdt.set('shared', 'from-a');
      crdt.set('only-a', 1);
    });
    await b.commit((crdt) => {
      crdt.set('shared', 'from-b');
      crdt.set('only-b', 2);
    });
    const deltaA = a.exportDelta();
    const deltaB = b.exportDelta();
    assert.ok(deltaA && deltaB);
    await a.importDelta(deltaB);
    await b.importDelta(deltaA);
    assert.deepEqual(a.state.liveValues(), b.state.liveValues());
    assert.equal(a.state.get('shared'), 'from-b');
    assert.equal(a.state.get('only-a'), 1);
    assert.equal(a.state.get('only-b'), 2);
    assert.equal(a.acknowledge(deltaA.sequence), 1);
    assert.equal(a.exportDelta(), null);
  });

  it('notifies subscribers on commit and load', async () => {
    const local = new MemoryStorage();
    const idb = new MemoryMirror();
    const store = new ExpeditionStore({ localStorage: local, indexedDb: idb, replicaId: 'A', clock: tickingClock() });
    const seen: ExpeditionSnapshot[] = [];
    const unsubscribe = store.subscribe((snapshot) => seen.push(snapshot));
    await store.commit((crdt) => crdt.set('km', 1));
    await store.load();
    assert.equal(seen.length, 2);
    unsubscribe();
    await store.commit((crdt) => crdt.set('km', 2));
    assert.equal(seen.length, 2);
  });

  it('reports the available mirrors without touching the network', () => {
    const store = new ExpeditionStore({ localStorage: null, indexedDb: null, replicaId: 'A', clock: tickingClock() });
    assert.deepEqual(store.mirrors, { localStorage: false, indexedDb: false });
    assert.equal(createIndexedDbMirror(), null, 'Node has no IndexedDB');
  });
});
