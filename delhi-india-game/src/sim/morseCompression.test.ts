import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePersistenceDiagram,
  decodeElevationProfile,
  decodePolyline,
  decodeSignedSequence,
  deltaZigZagDecode,
  deltaZigZagEncode,
  eliasFanoDecode,
  eliasFanoEncode,
  encodeElevationProfile,
  encodePolyline,
  encodeSignedSequence,
  extractCriticalPoints,
  extractSummitStages,
  zigzagDecode,
  zigzagEncode,
} from './morseCompression';

test('ZigZag is an involution over signed integers', () => {
  for (const v of [-1000, -7, -1, 0, 1, 7, 1000]) {
    assert.equal(zigzagDecode(zigzagEncode(v)), v);
  }
  assert.deepEqual([0, -1, 1, -2, 2].map(zigzagEncode), [0, 1, 2, 3, 4]);
});

test('Elias-Fano round-trips edge-case monotone sequences', () => {
  const cases: number[][] = [
    [],
    [0],
    [0, 0, 0],
    [0, 1, 2, 3, 4, 5],
    [3, 3, 3, 9, 9, 10, 500],
    Array.from({ length: 257 }, (_, i) => i * 13),
  ];
  for (const values of cases) {
    const decoded = Array.from(eliasFanoDecode(eliasFanoEncode(values)));
    assert.deepEqual(decoded, values);
  }
});

test('Elias-Fano rejects non-monotone input', () => {
  assert.throws(() => eliasFanoEncode([3, 1]), RangeError);
});

test('Elias-Fano beats a fixed-width encoding on clustered data', () => {
  const values = Array.from({ length: 512 }, (_, i) => 1000 + i * 2);
  const encoded = eliasFanoEncode(values);
  assert.ok(encoded.length < (values.length * 4) / 2, `${encoded.length} bytes`);
});

test('Delta-ZigZag round-trips arbitrary signed sequences', () => {
  const values = [0, 5, -3, 18, -20, 7, 7, -1];
  const prefix = deltaZigZagEncode(values);
  for (let i = 1; i < prefix.length; i++) assert.ok(prefix[i] >= prefix[i - 1]);
  assert.deepEqual(Array.from(deltaZigZagDecode(prefix)), values);
});

test('signed sequence packing is lossless', () => {
  const values = Array.from({ length: 400 }, (_, i) => Math.round(Math.sin(i * 0.13) * 1200));
  assert.deepEqual(Array.from(decodeSignedSequence(encodeSignedSequence(values))), values);
});

test('polyline compression is lossless within the quantum and exceeds 75%', () => {
  const points = Array.from({ length: 300 }, (_, i) => ({
    x: Math.round(1000 + i * 24 + Math.sin(i * 0.2) * 30),
    z: Math.round(-i * 18 + Math.cos(i * 0.17) * 22),
  }));
  const encoded = encodePolyline(points, 1);
  const decoded = decodePolyline(encoded);
  assert.equal(decoded.length, points.length);
  for (let i = 0; i < points.length; i++) {
    assert.ok(Math.abs(decoded[i].x - points[i].x) <= 1);
    assert.ok(Math.abs(decoded[i].z - points[i].z) <= 1);
  }
  const rawBytes = JSON.stringify(points).length;
  const ratio = 1 - encoded.length / rawBytes;
  assert.ok(ratio > 0.75, `compression ${(ratio * 100).toFixed(1)}% (${rawBytes} -> ${encoded.length})`);
});

test('elevation profile packing round-trips within half a metre', () => {
  const profile = Array.from({ length: 220 }, (_, i) => 225 + 900 * (1 - Math.cos(i * 0.03)) + Math.sin(i * 0.7) * 4);
  const decoded = decodeElevationProfile(encodeElevationProfile(profile, 0.5));
  assert.equal(decoded.length, profile.length);
  for (let i = 0; i < profile.length; i++) assert.ok(Math.abs(decoded[i] - profile[i]) <= 0.5);
});

test('critical points find valleys and peaks of a ridge profile', () => {
  const points = extractCriticalPoints([300, 320, 290, 500, 490, 510, 350, 280]);
  assert.deepEqual(
    points.map((p) => p.kind),
    ['minimum', 'maximum', 'minimum', 'maximum', 'minimum', 'maximum', 'minimum']
  );
  assert.equal(points[3].index, 3);
});

test('persistence pairs a younger basin with the merging pass', () => {
  const pairs = computePersistenceDiagram([0, 5, 2, 6, 0]);
  const passes = pairs.filter((p) => p.kind === 'pass');
  assert.equal(passes.length, 2);
  const shallow = passes.find((p) => Math.abs(p.birthM - 2) < 1e-9);
  assert.ok(shallow);
  assert.equal(shallow.deathM, 5);
  assert.ok(Math.abs(shallow.persistenceM - 3) < 1e-9);
  const essential = pairs.find((p) => p.kind === 'essential');
  assert.ok(essential);
  assert.equal(essential.deathM, Number.POSITIVE_INFINITY);
  assert.equal(essential.birthM, 0);
});

test('a monotone profile has no finite persistence pairs', () => {
  const pairs = computePersistenceDiagram([0, 1, 2, 3, 4]);
  assert.equal(pairs.filter((p) => p.kind === 'pass').length, 0);
  assert.equal(pairs.filter((p) => p.kind === 'essential').length, 1);
});

test('summit stages filter noise and rank by persistence', () => {
  const profile: number[] = [];
  for (let i = 0; i < 120; i++) {
    profile.push(400 + 260 * Math.sin((i / 120) * Math.PI * 2) + 200 * Math.sin((i / 120) * Math.PI * 6));
  }
  const stages = extractSummitStages(profile, 100, 150);
  assert.ok(stages.length >= 1);
  for (let i = 1; i < stages.length; i++) {
    assert.ok(stages[i - 1].persistenceM >= stages[i].persistenceM);
  }
  for (const stage of stages) {
    assert.ok(stage.climbM >= 0);
    assert.ok(stage.gradePct >= 0);
    assert.ok(stage.weather.tempDropC >= 0);
    assert.ok(stage.weather.mistBoost >= 0 && stage.weather.mistBoost <= 1);
    assert.match(stage.name, /Pass/);
  }
});
