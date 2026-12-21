import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDelta,
  canonicalJson,
  createExpeditionSnapshot,
  createMemoryStorage,
  decodeDelta,
  encodeDelta,
  ExpeditionStore,
  materialize,
  mergeSnapshots,
  openExpeditionEnvelope,
  sealExpeditionEnvelope,
  type ExpeditionDelta,
  type ExpeditionSnapshot,
} from './expeditionStore';

test('registers resolve concurrent writes by Lamport clock then actor', () => {
  const base = createExpeditionSnapshot('alice');
  const deltaA: ExpeditionDelta = {
    actor: 'alice',
    clock: 5,
    changes: { odometerKm: { value: 120, lamport: 5, actor: 'alice' } },
  };
  const deltaB: ExpeditionDelta = {
    actor: 'bob',
    clock: 6,
    changes: { odometerKm: { value: 200, lamport: 6, actor: 'bob' } },
  };
  const a = applyDelta(base, deltaA);
  const b = applyDelta(base, deltaB);
  assert.equal(materialize(mergeSnapshots(a, b)).odometerKm, 200);
  const tieA = applyDelta(base, { ...deltaA, changes: { odometerKm: { value: 1, lamport: 9, actor: 'aaa' } } });
  const tieB = applyDelta(base, { ...deltaA, changes: { odometerKm: { value: 2, lamport: 9, actor: 'zzz' } } });
  assert.equal(materialize(mergeSnapshots(tieA, tieB)).odometerKm, 2);
});

test('CRDT join is commutative, associative and idempotent', () => {
  const base = createExpeditionSnapshot('driver');
  const make = (actor: string, changes: ExpeditionDelta['changes']): ExpeditionSnapshot =>
    applyDelta(base, { actor, clock: Math.max(...Object.values(changes).map((r) => r.lamport)), changes });
  const a = make('a', { fuelPct: { value: 40, lamport: 3, actor: 'a' }, tolls: { value: 320, lamport: 1, actor: 'a' } });
  const b = make('b', { fuelPct: { value: 55, lamport: 4, actor: 'b' }, tires: { value: 0.2, lamport: 2, actor: 'b' } });
  const c = make('c', { tolls: { value: 410, lamport: 5, actor: 'c' }, tires: { value: 0.35, lamport: 2, actor: 'c' } });
  const value = (s: ExpeditionSnapshot) => canonicalJson({ clock: s.clock, fields: s.fields });
  assert.equal(value(mergeSnapshots(a, b)), value(mergeSnapshots(b, a)));
  assert.equal(value(mergeSnapshots(mergeSnapshots(a, b), c)), value(mergeSnapshots(a, mergeSnapshots(b, c))));
  assert.equal(value(mergeSnapshots(a, a)), value(a));
});

test('tombstones hide deleted fields without losing the register', () => {
  const base = createExpeditionSnapshot('driver');
  const withValue = applyDelta(base, {
    actor: 'driver',
    clock: 1,
    changes: { spareTyre: { value: true, lamport: 1, actor: 'driver' } },
  });
  const deleted = applyDelta(withValue, {
    actor: 'driver',
    clock: 2,
    changes: { spareTyre: { value: null, lamport: 2, actor: 'driver' } },
  });
  assert.equal(materialize(deleted).spareTyre, undefined);
  assert.ok('spareTyre' in deleted.fields);
});

test('delta encoding round-trips and stays under 500 bytes', () => {
  const delta: ExpeditionDelta = {
    actor: 'driver-7',
    clock: 170000,
    changes: {
      odometerKm: { value: 412.7, lamport: 170000, actor: 'driver-7' },
      fuelPct: { value: 63.5, lamport: 170000, actor: 'driver-7' },
      evBatteryPct: { value: 48.2, lamport: 170000, actor: 'driver-7' },
      tollLedgerInr: { value: 1840, lamport: 170000, actor: 'driver-7' },
      brakeWear: { value: 0.34, lamport: 170000, actor: 'driver-7' },
      unlockedRoutes: { value: ['nh44', 'nh5', 'sh-13'], lamport: 170000, actor: 'driver-7' },
    },
  };
  const encoded = encodeDelta(delta);
  assert.ok(encoded.length < 500, `delta is ${encoded.length} bytes`);
  const decoded = decodeDelta(encoded);
  assert.ok(decoded);
  assert.equal(decoded.actor, delta.actor);
  assert.equal(decoded.clock, delta.clock);
  assert.deepEqual(decoded.changes.unlockedRoutes.value, ['nh44', 'nh5', 'sh-13']);
  assert.equal(decoded.changes.fuelPct.lamport, 170000);
  assert.equal(decodeDelta('{not json'), null);
});

test('envelope checksum detects tampering', () => {
  const snapshot = createExpeditionSnapshot('driver');
  snapshot.fields.odometerKm = { value: 100, lamport: 4, actor: 'driver' };
  snapshot.clock = 4;
  const envelope = sealExpeditionEnvelope(snapshot);
  const raw = JSON.stringify(envelope);
  assert.ok(openExpeditionEnvelope(raw));
  const tampered = JSON.stringify({ ...envelope, payload: { ...envelope.payload, clock: 999 } });
  assert.equal(openExpeditionEnvelope(tampered), null);
  assert.equal(openExpeditionEnvelope('not json'), null);
  assert.equal(openExpeditionEnvelope(null), null);
});

test('dual mirror survives a crashed primary write', async () => {
  const mirror = createMemoryStorage('mirror');
  const failingPrimary = createMemoryStorage('primary');
  failingPrimary.setItem = async () => {
    throw new Error('quota exceeded');
  };
  let tick = 100;
  const store = await ExpeditionStore.open({
    primary: failingPrimary,
    mirror,
    actor: 'driver',
    clock: () => tick++,
  });
  const result = await store.save({ odometerKm: 88.5, fuelPct: 52 });
  assert.equal(result.primaryOk, false);
  assert.equal(result.mirrorOk, true);
  assert.equal(result.persisted, true);

  const recovered = await ExpeditionStore.open({
    primary: createMemoryStorage('primary'),
    mirror,
    actor: 'driver',
    clock: () => tick++,
  });
  assert.equal(recovered.values.odometerKm, 88.5);
  assert.equal(recovered.values.fuelPct, 52);
});

test('a corrupted mirror is quarantined and the healthy one wins', async () => {
  const primary = createMemoryStorage('primary');
  const mirror = createMemoryStorage('mirror');
  let tick = 1;
  const store = await ExpeditionStore.open({ primary, mirror, actor: 'driver', clock: () => tick++ });
  await store.save({ odometerKm: 210, tollLedgerInr: 640 });
  await mirror.setItem('ncr_expedition_crdt_v1', '{"v":1,"checksum":"deadbeef","payload":{}}');

  const reloaded = await ExpeditionStore.open({ primary, mirror, actor: 'driver', clock: () => tick++ });
  assert.equal(reloaded.values.odometerKm, 210);
  assert.equal(reloaded.values.tollLedgerInr, 640);
});

test('two diverged mirrors merge to the union of their registers', async () => {
  const primary = createMemoryStorage('primary');
  const mirror = createMemoryStorage('mirror');
  let tick = 1;
  const a = await ExpeditionStore.open({ primary, mirror, actor: 'alice', clock: () => tick++ });
  await a.save({ fuelPct: 70, odometerKm: 10 });
  // Simulate a second tab that only saw the mirror, then wrote back.
  const b = await ExpeditionStore.open({
    primary: mirror,
    mirror: createMemoryStorage('b-only'),
    actor: 'bob',
    clock: () => 1000 + tick++,
  });
  await b.save({ tires: 0.4 });
  const raw = await mirror.getItem('ncr_expedition_crdt_v1');
  assert.ok(raw);
  await primary.setItem('ncr_expedition_crdt_v1', raw as string);

  const merged = await ExpeditionStore.open({ primary, mirror, actor: 'alice', clock: () => tick++ });
  assert.equal(merged.values.fuelPct, 70);
  assert.equal(merged.values.odometerKm, 10);
  assert.equal(merged.values.tires, 0.4);
});

test('empty saves are no-ops and remote deltas merge idempotently', async () => {
  const store = await ExpeditionStore.open({
    primary: createMemoryStorage('primary'),
    mirror: createMemoryStorage('mirror'),
    actor: 'driver',
    clock: () => 7,
  });
  const noop = await store.save({});
  assert.equal(noop.deltaBytes, 0);
  const delta: ExpeditionDelta = {
    actor: 'remote',
    clock: 50,
    changes: { landslideRisk: { value: 0.62, lamport: 50, actor: 'remote' } },
  };
  assert.equal(store.mergeRemote(delta), true);
  assert.equal(store.mergeRemote(delta), false);
  assert.equal(store.values.landslideRisk, 0.62);
});
