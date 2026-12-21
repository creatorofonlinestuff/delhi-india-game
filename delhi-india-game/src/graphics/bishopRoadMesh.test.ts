import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyClothoidTransitions,
  buildBishopRoadMesh,
  buildRoadFrames,
  computeArcLengths,
  computeBankAngleRad,
  computeRotationMinimizingFrames,
  computeSignedCurvature,
  computeTangents,
  createCorridorClearanceField,
  createRoadCorridor,
  dotV3,
  getRoadCorridorClearance,
  lengthV3,
  sampleRoadCorridor,
  v3,
  type RoadCenterlinePoint,
  type Vec3,
} from './bishopRoadMesh';

function helix(turns = 2.5): Vec3[] {
  const points: Vec3[] = [];
  const count = 120;
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2 * turns;
    points.push(v3(Math.cos(t) * 40, t * 1.5, Math.sin(t) * 40));
  }
  return points;
}

function circularArc(radiusM: number, clockwise: boolean): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i <= 60; i++) {
    const t = (i / 60) * Math.PI * 0.8;
    const sign = clockwise ? 1 : -1;
    points.push(v3(sign * radiusM * Math.sin(t), 0, -radiusM * Math.cos(t)));
  }
  return points;
}

function straight(): Vec3[] {
  return Array.from({ length: 20 }, (_, i) => v3(0, i * 2, -i * 30));
}

describe('Bishop road mesh and corridor clearance', () => {
  it('produces orthonormal parallel-transport frames on a helix', () => {
    const frames = computeRotationMinimizingFrames(helix());
    assert.equal(frames.length, 120);
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      assert.ok(Math.abs(lengthV3(f.tangent) - 1) < 1e-9);
      assert.ok(Math.abs(lengthV3(f.normal) - 1) < 1e-9);
      assert.ok(Math.abs(lengthV3(f.binormal) - 1) < 1e-9);
      assert.ok(Math.abs(dotV3(f.tangent, f.normal)) < 1e-9);
      assert.ok(Math.abs(dotV3(f.tangent, f.binormal)) < 1e-9);
      assert.ok(Math.abs(dotV3(f.normal, f.binormal)) < 1e-9);
      const handed = v3(
        f.tangent.y * f.normal.z - f.tangent.z * f.normal.y,
        f.tangent.z * f.normal.x - f.tangent.x * f.normal.z,
        f.tangent.x * f.normal.y - f.tangent.y * f.normal.x
      );
      assert.ok(dotV3(handed, f.binormal) > 0.999);
      if (i > 0) {
        assert.ok(dotV3(frames[i - 1].normal, f.normal) > 0, `normal flipped at ${i}`);
      }
    }
  });

  it('keeps the normal road-up on a straight road', () => {
    const frames = computeRotationMinimizingFrames(straight());
    for (const f of frames) {
      assert.ok(Math.abs(f.normal.x) < 1e-9);
      assert.ok(f.normal.y > 0.99);
    }
  });

  it('survives duplicate points without NaNs', () => {
    const points = [v3(0, 0, 0), v3(0, 0, 0), v3(0, 0, -10), v3(0, 0, -20), v3(0, 0, -20)];
    const frames = computeRotationMinimizingFrames(points);
    for (const f of frames) {
      for (const c of [f.tangent, f.normal, f.binormal]) {
        assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z));
      }
    }
  });

  it('computes arc length and tangents consistently', () => {
    const s = computeArcLengths(straight());
    assert.equal(s[0], 0);
    for (let i = 1; i < s.length; i++) assert.ok(Math.abs(s[i] - s[i - 1] - Math.hypot(0, 2, 30)) < 1e-9);
    const tangents = computeTangents(straight());
    for (const t of tangents) assert.ok(Math.abs(t.z + 30 / Math.hypot(2, 30)) < 1e-9);
  });

  it('detects right and left curvature with the correct sign', () => {
    const right = computeSignedCurvature(circularArc(80, true));
    const left = computeSignedCurvature(circularArc(80, false));
    assert.ok(right[30] > 0, `right ${right[30]}`);
    assert.ok(left[30] < 0, `left ${left[30]}`);
    assert.ok(Math.abs(right[30] - 1 / 80) < 0.02);
  });

  it('ramps curvature linearly through clothoid transitions', () => {
    const curvature = [0, 0, ...new Array(10).fill(0.01), 0, 0];
    const s = curvature.map((_, i) => i * 10);
    const out = applyClothoidTransitions(curvature, s, 20);
    assert.equal(out[0], 0);
    assert.equal(out[2], 0);
    assert.ok(Math.abs(out[3] - 0.005) < 1e-12, `half ramp ${out[3]}`);
    assert.ok(Math.abs(out[4] - 0.01) < 1e-12);
    assert.ok(Math.abs(out[10] - 0.005) < 1e-12, `exit ramp ${out[10]}`);
    assert.equal(out[12], 0);
  });

  it('banks into the curve and clamps at the design maximum', () => {
    const gentle = computeBankAngleRad(1 / 400, 60, 8);
    const steep = computeBankAngleRad(1 / 12, 120, 8);
    assert.ok(gentle > 0);
    assert.ok(Math.abs(steep - (8 * Math.PI) / 180) < 1e-9);
    assert.ok(computeBankAngleRad(-1 / 100, 70, 8) < 0);
  });

  it('builds a watertight ribbon with the requested width', () => {
    const points: RoadCenterlinePoint[] = straight();
    const mesh = buildBishopRoadMesh(points, { roadWidthM: 8, shoulderM: 2 });
    assert.equal(mesh.positions.length, points.length * 2 * 3);
    assert.equal(mesh.indices.length, (points.length - 1) * 6);
    for (let i = 0; i < points.length; i++) {
      const lx = mesh.positions[i * 6];
      const lz = mesh.positions[i * 6 + 2];
      const rx = mesh.positions[i * 6 + 3];
      const rz = mesh.positions[i * 6 + 5];
      assert.ok(Math.abs(Math.hypot(rx - lx, rz - lz) - 8) < 1e-5);
    }
    for (const v of mesh.positions) assert.ok(Number.isFinite(v));
    assert.equal(mesh.bankingRad.length, points.length);
  });

  it('generates tunnel wall rings only inside the tunnel range', () => {
    const points = straight();
    const corridor = createRoadCorridor(points, {
      roadWidthM: 8,
      shoulderM: 2,
      tunnelRanges: [{ startS: 100, endS: 300, halfWidthM: 3.2, crownHeightM: 5.4 }],
    });
    const mesh = buildBishopRoadMesh(points, {
      roadWidthM: 8,
      shoulderM: 2,
      tunnelRanges: [{ startS: 100, endS: 300, halfWidthM: 3.2, crownHeightM: 5.4 }],
    });
    assert.ok(mesh.tunnelPositions.length > 0);
    assert.ok(mesh.tunnelIndices.length > 0);
    const outside = sampleRoadCorridor(corridor, points[0].x, points[0].z);
    const inside = sampleRoadCorridor(corridor, points[8].x, points[8].z);
    assert.equal(outside.inTunnel, false);
    assert.equal(inside.inTunnel, true);
    assert.ok(inside.effectiveHalfWidthM < outside.effectiveHalfWidthM);
  });

  it('reports signed clearance: positive on the road, zero at the edge, negative in rock', () => {
    const points = straight();
    const corridor = createRoadCorridor(points, { roadWidthM: 8, shoulderM: 2 });
    const centre = points[6];
    assert.ok(Math.abs(getRoadCorridorClearance(corridor, centre.x, centre.z) - 6) < 1e-9);
    assert.ok(Math.abs(getRoadCorridorClearance(corridor, centre.x + 6, centre.z)) < 1e-6);
    assert.ok(getRoadCorridorClearance(corridor, centre.x + 9, centre.z) < 0);
    assert.ok(getRoadCorridorClearance(corridor, centre.x, centre.z + 800) < 0, 'past the route end');
    const field = createCorridorClearanceField(corridor);
    assert.equal(field(centre.x, centre.z), getRoadCorridorClearance(corridor, centre.x, centre.z));
  });

  it('is 1-Lipschitz across the corridor boundary (no clipping discontinuity)', () => {
    const points = helix(1.2).map((p) => v3(p.x, p.y, p.z));
    const corridor = createRoadCorridor(points, { roadWidthM: 7, shoulderM: 1 });
    const field = createCorridorClearanceField(corridor);
    let previous = field(points[30].x - 20, points[30].z);
    for (let d = -19.5; d <= 20; d += 0.5) {
      const current = field(points[30].x + d, points[30].z);
      assert.ok(Math.abs(current - previous) <= 0.55, `jump at d=${d}: ${previous} → ${current}`);
      previous = current;
    }
  });

  it('handles an empty centreline', () => {
    const frames = buildRoadFrames([]);
    assert.equal(frames.length, 0);
    const corridor = createRoadCorridor([]);
    assert.equal(getRoadCorridorClearance(corridor, 0, 0), Number.NEGATIVE_INFINITY);
  });
});
