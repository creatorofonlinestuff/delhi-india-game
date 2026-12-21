import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMorseSmaleComplex,
  computePersistenceDiagram,
  decodeElevationProfile,
  decodePolyline,
  decodeSignedSequence,
  deltaZigZagDecode,
  deltaZigZagEncode,
  eliasFanoBitEstimate,
  eliasFanoDecode,
  eliasFanoEncode,
  encodeElevationProfile,
  encodePolyline,
  encodeSignedSequence,
  extractCriticalPoints,
  extractSummitStages,
  packRoutePolyline,
  unpackRoutePolyline,
  zigzagDecode,
  zigzagEncode,
  type RoutePoint2D,
} from './morseCompression';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 600-sample NCR → Kasauli → Narkanda-style profile and polyline. */
function syntheticRoute(samples = 600): { points: RoutePoint2D[]; elevations: number[] } {
  const rand = mulberry32(1234);
  const points: RoutePoint2D[] = [];
  const elevations: number[] = [];
  let x = 0;
  let z = 0;
  let heading = 0;
  for (let i = 0; i < samples; i++) {
    const u = i / samples;
    heading += Math.sin(u * 21) * 0.045 + Math.sin(u * 7.3) * 0.06;
    const step = 120 + 30 * Math.sin(u * 13);
    x += Math.cos(heading) * step;
    z -= Math.sin(heading + Math.PI / 2) * step;
    points.push({ x: Number(x.toFixed(1)), z: Number(z.toFixed(1)) });
    const climb = 225 + 1340 * u;
    const ridge = 65 * Math.sin(u * Math.PI * 9) + 32 * Math.sin(u * Math.PI * 23 + 1.2);
    elevations.push(Number((climb + ridge + (rand() - 0.5) * 6).toFixed(1)));
  }
  return { points, elevations };
}

describe('Morse-Smale persistence and Elias-Fano compression', () => {
  it('round-trips Elias-Fano on sorted sequences with duplicates', () => {
    const cases = [
      [],
      [0],
      [5, 5, 5],
      [0, 1, 2, 3, 100, 100, 1000],
      Array.from({ length: 400 }, (_, i) => Math.floor(i * i * 0.37)),
    ];
    for (const values of cases) {
      const decoded = eliasFanoDecode(eliasFanoEncode(values));
      assert.deepEqual([...decoded], values);
    }
  });

  it('rejects unsorted Elias-Fano input', () => {
    assert.throws(() => eliasFanoEncode([5, 3]), /non-decreasing/);
    assert.throws(() => eliasFanoDecode(new Uint8Array([0, 0, 0, 0, 0, 0, 0])), /magic/);
  });

  it('estimates Elias-Fano bit usage within one byte of the real codec', () => {
    const values = Array.from({ length: 200 }, (_, i) => i * 7);
    const actual = (eliasFanoEncode(values).length - 7) * 8;
    const estimate = eliasFanoBitEstimate(values.length, values[values.length - 1] + 1);
    assert.ok(Math.abs(actual - estimate) <= 8, `${actual} vs ${estimate}`);
  });

  it('round-trips ZigZag and Delta-ZigZag for signed sequences', () => {
    for (const v of [0, 1, -1, 2, -2, 12345, -12345]) assert.equal(zigzagDecode(zigzagEncode(v)), v);
    const values = [225, 260, 254, 900, 880, 1560, 1490];
    const encoded = deltaZigZagEncode(values);
    for (let i = 1; i < encoded.length; i++) assert.ok(encoded[i] >= encoded[i - 1]);
    assert.deepEqual([...deltaZigZagDecode(encoded)], values);
  });

  it('round-trips signed sequences through the Elias-Fano codec', () => {
    const values = [0, -3, 4, 4, 80, -120, 5000];
    assert.deepEqual([...decodeSignedSequence(encodeSignedSequence(values))], values);
  });

  it('round-trips the polyline within its quantum', () => {
    const { points } = syntheticRoute(200);
    const encoded = encodePolyline(points, 0.5);
    const decoded = decodePolyline(encoded);
    assert.equal(decoded.length, points.length);
    for (let i = 0; i < points.length; i++) {
      assert.ok(Math.abs(decoded[i].x - points[i].x) <= 0.25);
      assert.ok(Math.abs(decoded[i].z - points[i].z) <= 0.25);
    }
  });

  it('round-trips the elevation profile within its quantum', () => {
    const { elevations } = syntheticRoute(300);
    const decoded = decodeElevationProfile(encodeElevationProfile(elevations, 0.5));
    assert.equal(decoded.length, elevations.length);
    for (let i = 0; i < elevations.length; i++) assert.ok(Math.abs(decoded[i] - elevations[i]) <= 0.26);
  });

  it('compresses a full route by more than 80% versus JSON', () => {
    const { points, elevations } = syntheticRoute(600);
    const packed = packRoutePolyline(points, elevations);
    assert.ok(
      packed.reductionVsJson > 0.8,
      `JSON reduction ${(packed.reductionVsJson * 100).toFixed(1)}% (${packed.bytes.length}/${packed.jsonBytes})`
    );
    assert.ok(packed.reductionVsFloat64 > 0.9);
    assert.ok(packed.reductionVsInt16 > 0.6);
    const unpacked = unpackRoutePolyline(packed);
    assert.equal(unpacked.points.length, points.length);
    assert.equal(unpacked.elevationsM.length, elevations.length);
    for (let i = 0; i < elevations.length; i++) {
      assert.ok(Math.abs(unpacked.elevationsM[i] - elevations[i]) <= 0.26);
    }
  });

  it('finds the right critical points on a two-peak profile', () => {
    const critical = extractCriticalPoints([0, 5, 1, 6, 0]);
    assert.deepEqual(
      critical.map((c) => [c.index, c.kind]),
      [
        [0, 'minimum'],
        [1, 'maximum'],
        [2, 'minimum'],
        [3, 'maximum'],
        [4, 'minimum'],
      ]
    );
  });

  it('pairs the younger basin at each merge with standard persistence', () => {
    const pairs = computePersistenceDiagram([0, 5, 1, 6, 0]).filter((p) => p.kind === 'pass');
    assert.equal(pairs.length, 2);
    assert.deepEqual(
      pairs.map((p) => p.persistenceM).sort((a, b) => a - b),
      [4, 6]
    );
    const essential = computePersistenceDiagram([0, 5, 1, 6, 0]).find((p) => p.kind === 'essential');
    assert.ok(essential && essential.persistenceM === Number.POSITIVE_INFINITY);
  });

  it('builds Morse-Smale edges from peaks to their two valleys', () => {
    const complex = buildMorseSmaleComplex([0, 5, 1, 6, 0]);
    assert.equal(complex.edges.length, 4);
    assert.deepEqual(
      complex.edges.map((e) => [e.fromMaxIndex, e.toMinIndex]).sort(),
      [
        [1, 0],
        [1, 2],
        [3, 2],
        [3, 4],
      ].sort()
    );
    assert.equal(complex.ascendingManifolds.length, 3);
    assert.equal(complex.summitOrder[0].maxIndex, 3);
    assert.equal(complex.summitOrder[0].persistenceM, 6);
  });

  it('names summit climb stages from high-persistence passes', () => {
    const { elevations } = syntheticRoute(600);
    const stages = extractSummitStages(elevations, 120, 10);
    assert.ok(stages.length >= 2);
    assert.equal(new Set(stages.map((s) => s.id)).size, stages.length);
    for (let i = 1; i < stages.length; i++) assert.ok(stages[i - 1].persistenceM >= stages[i].persistenceM);
    for (const stage of stages) {
      assert.ok(stage.name.length > 3);
      assert.ok(stage.climbM > 0);
      assert.ok(stage.gradePct >= 0);
      assert.ok(stage.weather.mistBoost >= 0 && stage.weather.mistBoost <= 0.9);
    }
  });
});
