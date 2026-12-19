import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ResilientStore,
  type ResilientStoreOptions,
  type StorageLike,
} from './resilientStorage';

class FakeStorage implements StorageLike {
  private map = new Map<string, string>();
  maxBytes = Number.POSITIVE_INFINITY;

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    if (key.length + value.length > this.maxBytes) {
      throw new Error('QuotaExceededError');
    }
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  get length(): number {
    return this.map.size;
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}

function makeStore(backend: StorageLike | null, extra: Partial<ResilientStoreOptions> = {}) {
  let n = 0;
  return new ResilientStore({
    namespace: 'test',
    schemaVersion: 2,
    backend,
    now: () => 1_700_000_000_000,
    idFactory: () => `id_${n++}`,
    ...extra,
  });
}

test('resilient store round-trips versioned values and falls back when empty', () => {
  const backend = new FakeStorage();
  const store = makeStore(backend);
  assert.deepEqual(store.get('settings', { units: 'km' }), { units: 'km' });
  assert.equal(store.set('settings', { units: 'mi', volume: 0.6 }), true);
  assert.deepEqual(store.get('settings', { units: 'km' }), { units: 'mi', volume: 0.6 });
  const raw = JSON.parse(backend.getItem('test:settings')!);
  assert.equal(raw.v, 2);
  assert.equal(raw.savedAt, 1_700_000_000_000);
});

test('corrupted JSON is quarantined and never crashes the load', () => {
  const backend = new FakeStorage();
  backend.setItem('test:progress', '{this is not json');
  const store = makeStore(backend);
  let value: { km: number } | null = null;
  assert.doesNotThrow(() => {
    value = store.get<{ km: number } | null>('progress', null);
  });
  assert.equal(value, null);
  assert.equal(backend.getItem('test:progress'), null);
  assert.ok(backend.getItem('test:progress:quarantine')?.includes('corrupt-json'));
});

test('stale schema versions migrate when possible and reset cleanly otherwise', () => {
  const backend = new FakeStorage();
  backend.setItem('test:career', JSON.stringify({ v: 0, savedAt: 1, data: { xp: 12 } }));
  const store = makeStore(backend);
  const migrated = store.get('career', { xp: 0, rank: 'driver' }, (old) => ({
    xp: Number((old as { xp?: number }).xp ?? 0),
    rank: 'driver',
  }));
  assert.deepEqual(migrated, { xp: 12, rank: 'driver' });

  backend.setItem('test:telemetry', JSON.stringify({ v: 0, savedAt: 1, data: [1, 2, 3] }));
  assert.deepEqual(store.get('telemetry', [] as number[]), []);
  assert.ok(backend.getItem('test:telemetry:quarantine')?.includes('schema-v0'));
});

test('quota overflow degrades gracefully and keeps the previous good value', () => {
  const backend = new FakeStorage();
  const store = makeStore(backend);
  assert.equal(store.set('journal', { note: 'small' }), true);
  backend.maxBytes = 120;
  let saved = true;
  assert.doesNotThrow(() => {
    saved = store.set('journal', { note: 'x'.repeat(4000) });
  });
  assert.equal(saved, false);
  assert.equal(store.getStatus(), 'degraded');
  assert.deepEqual(store.get('journal', null), { note: 'small' });
});

test('missing storage backend is a no-op instead of an exception', () => {
  const store = makeStore(null);
  assert.deepEqual(store.get('anything', { ok: true }), { ok: true });
  assert.equal(store.set('anything', 1), false);
  assert.equal(store.getStatus(), 'degraded');
});

test('outbox persists failed mutations and clears them once the sender succeeds', async () => {
  const backend = new FakeStorage();
  const store = makeStore(backend);
  store.enqueue('journey_save', { km: 10 });
  store.enqueue('wallet', { fine: 500 });
  assert.equal(store.listOutbox().length, 2);

  const failing = await store.flushOutbox(async (m) => m.kind !== 'journey_save');
  assert.deepEqual(failing, { sent: 1, pending: 1 });
  assert.equal(store.listOutbox()[0].kind, 'journey_save');
  assert.equal(store.listOutbox()[0].attempts, 1);
  assert.equal(store.getStatusLabel(), 'Local Mode (Synced Locally)');

  const recovered = await store.flushOutbox(async () => true);
  assert.deepEqual(recovered, { sent: 1, pending: 0 });
  assert.equal(store.listOutbox().length, 0);
  assert.equal(store.getStatusLabel(), 'Synced');
});

test('outbox survives a new store instance (persistent across reloads)', () => {
  const backend = new FakeStorage();
  const first = makeStore(backend);
  first.enqueue('settings', { theme: 'dark' });
  const second = makeStore(backend);
  assert.equal(second.listOutbox().length, 1);
  assert.deepEqual(second.listOutbox()[0].payload, { theme: 'dark' });
});

test('large payload helper never throws without IndexedDB', async () => {
  const backend = new FakeStorage();
  backend.maxBytes = 150;
  const store = makeStore(backend);
  const saved = await store.setLarge('snapshot', { blob: 'y'.repeat(1000) });
  assert.equal(saved, false);
  assert.deepEqual(await store.getLarge('snapshot', { blob: '' }), { blob: '' });
});
