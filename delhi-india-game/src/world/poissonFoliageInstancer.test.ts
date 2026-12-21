import assert from 'node:assert/strict';
import test from 'node:test';
import { getRoadCorridorClearance, type Vec3 } from './bishopRoadMesh';
import {
  buildFoliageField,
  cantileverDeflectionAtM,
  cantileverTipDeflectionM,
  createSeededRng,
  poissonDiskSample,
  speciesForAltitude,
  swayAngleRad,
  windForceN,
  writeWindMatrices,
} from './poissonFoliageInstancer';

const region = { minX: 0, maxX: 120, minZ: 0, maxZ: 120 };

test('Poisson-disk points respect the minimum separation and the region', () => {
  const points = poissonDiskSample(region, 6, 11);
  assert.ok(points.length > 20);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    assert.ok(p.x >= region.minX && p.x <= region.maxX);
    assert.ok(p.z >= region.minZ && p.z <= region.maxZ);
    for (let j = i + 1; j < points.length; j++) {
      const d = Math.hypot(p.x - points[j].x, p.z - points[j].z);
      assert.ok(d >= 6 - 1e-9, `separation ${d} < 6`);
    }
  }
});

test('Poisson sampling is deterministic and radius-sensitive', () => {
  const a = poissonDiskSample(region, 5, 42);
  const b = poissonDiskSample(region, 5, 42);
  assert.deepEqual(a, b);
  const c = poissonDiskSample(region, 5, 43);
  assert.notDeepEqual(a, c);
  const dense = poissonDiskSample(region, 3, 42);
  assert.ok(dense.length > a.length);
});

test('degenerate regions return no points', () => {
  assert.deepEqual(poissonDiskSample({ minX: 0, maxX: 0, minZ: 0, maxZ: 10 }, 2, 1), []);
});

test('foliage avoids the road corridor', () => {
  const centerline: Vec3[] = Array.from({ length: 30 }, (_, i) => ({ x: 0, y: 300, z: -i * 5 }));
  const halfWidth = 8;
  const field = buildFoliageField({
    region: { minX: -80, maxX: 80, minZ: -140, maxZ: 10 },
    spacingM: 7,
    seed: 7,
    altitudeM: 1500,
    isAllowed: (x, z) => getRoadCorridorClearance(x, z, centerline, halfWidth) > 2,
  });
  assert.ok(field.instances.length > 10);
  for (const instance of field.instances) {
    assert.ok(getRoadCorridorClearance(instance.x, instance.z, centerline, halfWidth) > 2);
  }
  for (const instance of field.instances) {
    assert.ok(instance.headingRad >= 0 && instance.headingRad < Math.PI * 2);
    assert.ok(instance.scale >= 0.78 && instance.scale <= 1.33);
    assert.ok(instance.speciesIndex >= 0 && instance.speciesIndex < field.species.length);
  }
});

test('species mix follows the altitude band', () => {
  assert.deepEqual(speciesForAltitude(300).map((s) => s.id), ['banyan', 'neem', 'gulmohar']);
  assert.deepEqual(speciesForAltitude(1560).map((s) => s.id), ['deodar', 'chir_pine']);
});

test('cantilever deflection is cubic at the tip and monotone along the beam', () => {
  const force = 400;
  const length = 10;
  const EI = 2e6;
  const tip = cantileverTipDeflectionM(force, length, EI);
  assert.ok(Math.abs(tip - (force * length ** 3) / (3 * EI)) < 1e-12);
  assert.ok(Math.abs(cantileverDeflectionAtM(force, length, EI, length) - tip) < 1e-12);
  assert.equal(cantileverDeflectionAtM(force, length, EI, 0), 0);
  let previous = -1;
  for (let y = 0; y <= length; y += 1) {
    const d = cantileverDeflectionAtM(force, length, EI, y);
    assert.ok(d >= previous);
    previous = d;
  }
  assert.ok(cantileverTipDeflectionM(force * 2, length, EI) > tip);
  assert.ok(cantileverTipDeflectionM(force, length, EI * 2) < tip);
});

test('wind force follows the quadratic drag law', () => {
  const base = windForceN({ speedMs: 10, directionRad: 0, gust: 1 }, 4);
  const faster = windForceN({ speedMs: 20, directionRad: 0, gust: 1 }, 4);
  assert.ok(Math.abs(faster / base - 4) < 1e-9);
  const gust = windForceN({ speedMs: 10, directionRad: 0, gust: 2 }, 4);
  assert.ok(Math.abs(gust / base - 4) < 1e-9);
  assert.equal(windForceN({ speedMs: 0, directionRad: 0 }, 4), 0);
});

test('sway grows with wind and stays bounded', () => {
  const field = buildFoliageField({ region, spacingM: 12, seed: 3, altitudeM: 1600 });
  const instance = field.instances[0];
  const species = field.species[instance.speciesIndex];
  const calm = swayAngleRad(instance, species, 0, { speedMs: 0, directionRad: 0 });
  const windy = swayAngleRad(instance, species, 0, { speedMs: 22, directionRad: 0, gust: 1.4 });
  assert.ok(windy > calm);
  for (let t = 0; t < 20; t += 0.7) {
    const angle = swayAngleRad(instance, species, t, { speedMs: 18, directionRad: 1 });
    assert.ok(Number.isFinite(angle));
    assert.ok(Math.abs(angle) <= 0.4);
  }
});

test('instance matrices are finite, correctly translated and orthonormal up to scale', () => {
  const field = buildFoliageField({ region, spacingM: 10, seed: 5, altitudeM: 400 });
  const out = new Float32Array(field.instances.length * 16);
  const written = writeWindMatrices(field, 2.5, { speedMs: 12, directionRad: 0.7 }, out);
  assert.equal(written, field.instances.length);
  for (let i = 0; i < written; i++) {
    const o = i * 16;
    for (let k = 0; k < 16; k++) assert.ok(Number.isFinite(out[o + k]));
    assert.ok(Math.abs(out[o + 12] - field.instances[i].x) < 1e-4);
    assert.ok(Math.abs(out[o + 14] - field.instances[i].z) < 1e-4);
    assert.equal(out[o + 15], 1);
    assert.equal(out[o + 3], 0);
    const right = [out[o], out[o + 1], out[o + 2]];
    const up = [out[o + 4], out[o + 5], out[o + 6]];
    const forward = [out[o + 8], out[o + 9], out[o + 10]];
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    assert.ok(Math.abs(dot(right, up)) < 1e-6);
    assert.ok(Math.abs(dot(right, forward)) < 1e-6);
    assert.ok(Math.abs(dot(up, forward)) < 1e-6);
    const s = field.instances[i].scale;
    assert.ok(Math.abs(Math.hypot(...right) - s) < 1e-6);
    assert.ok(Math.abs(Math.hypot(...up) - s) < 1e-6);
  }
});

test('matrix writer refuses an undersized buffer', () => {
  const field = buildFoliageField({ region, spacingM: 10, seed: 5 });
  assert.equal(writeWindMatrices(field, 0, { speedMs: 5, directionRad: 0 }, new Float32Array(4)), 0);
});

test('seeded RNG is reproducible', () => {
  const a = createSeededRng(99);
  const b = createSeededRng(99);
  for (let i = 0; i < 10; i++) assert.equal(a(), b());
});
