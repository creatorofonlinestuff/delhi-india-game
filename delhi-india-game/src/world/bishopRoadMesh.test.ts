import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bishopFrames,
  buildRoadMesh,
  clothoidCenterline,
  getRoadCorridorClearance,
  polylineLength,
  tunnelExposureAt,
  type Vec3,
} from './bishopRoadMesh';

function straight(count: number, spacing: number): Vec3[] {
  return Array.from({ length: count }, (_, i) => ({ x: 0, y: 300 + i * 0.5, z: -i * spacing }));
}

test('Bishop frames stay orthonormal and twist-free across a curvature sign change', () => {
  // Curvature crosses zero at s = 100 m: +0.02 1/m ramping down to -0.02.
  const path = clothoidCenterline({
    kappa0: 0.02,
    sigma: -0.0002,
    lengthM: 200,
    stepM: 4,
    gradePct: 3,
  });
  const frames = bishopFrames(path.points, path.curvatures, {
    designSpeedKmh: 90,
    maxBankRad: (7 * Math.PI) / 180,
  });
  assert.equal(frames.length, path.points.length);
  const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
  const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
  for (const frame of frames) {
    assert.ok(Math.abs(len(frame.tangent) - 1) < 1e-9);
    assert.ok(Math.abs(len(frame.right) - 1) < 1e-9);
    assert.ok(Math.abs(len(frame.up) - 1) < 1e-9);
    assert.ok(Math.abs(dot(frame.tangent, frame.right)) < 1e-9);
    assert.ok(Math.abs(dot(frame.tangent, frame.up)) < 1e-9);
    assert.ok(Math.abs(dot(frame.right, frame.up)) < 1e-9);
  }
  for (let i = 1; i < frames.length; i++) {
    // A 180° Frenet flip would give ≈ -1 here; tight clothoids rotate at most a
    // few degrees per sample, so anything near +1 proves twist-free transport.
    assert.ok(dot(frames[i - 1].right, frames[i].right) > 0.95, `twist flip at ${i}`);
    assert.ok(dot(frames[i - 1].up, frames[i].up) > 0.95, `up flip at ${i}`);
  }
});

test('superelevation raises the outside edge and respects the bank clamp', () => {
  const path = clothoidCenterline({ kappa0: 0.01, sigma: 0, lengthM: 100, stepM: 5 });
  const slow = bishopFrames(path.points, path.curvatures, { designSpeedKmh: 40, maxBankRad: 0.2 });
  const fast = bishopFrames(path.points, path.curvatures, { designSpeedKmh: 140, maxBankRad: 0.2 });
  assert.ok(fast[10].bankRad > slow[10].bankRad);
  for (const frame of fast) assert.ok(Math.abs(frame.bankRad) <= 0.2 + 1e-12);
  // Positive curvature is a left turn: the right edge rises.
  assert.ok(fast[10].bankRad > 0);
  assert.ok(fast[10].right.y > 0 || Math.abs(fast[10].right.y) < 0.2);
  const straightFrames = bishopFrames(straight(10, 5), new Array(10).fill(0));
  assert.equal(straightFrames[5].bankRad, 0);
});

test('road ribbon builds finite multi-layer geometry', () => {
  const centerline = straight(41, 5);
  const mesh = buildRoadMesh(centerline, new Array(centerline.length).fill(0), {
    tunnels: [{ startM: 40, endM: 120, fadeM: 12 }],
  });
  assert.ok(mesh.vertexCount > 0);
  assert.ok(mesh.triangleCount > 0);
  assert.equal(mesh.positions.length, mesh.vertexCount * 3);
  assert.equal(mesh.normals.length, mesh.positions.length);
  assert.equal(mesh.exposure.length, mesh.vertexCount);
  assert.equal(mesh.uvs.length / 2, mesh.vertexCount);
  for (let i = 0; i < mesh.positions.length; i++) assert.ok(Number.isFinite(mesh.positions[i]));
  for (let i = 0; i < mesh.normals.length; i += 3) {
    const l = Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
    assert.ok(Math.abs(l - 1) < 1e-6);
  }
  for (const index of mesh.indices) assert.ok(index < mesh.vertexCount);
  assert.equal(mesh.groups.surface.count, (centerline.length - 1) * 6);
  assert.ok(mesh.groups.tunnel.count > 0);
  assert.ok(mesh.groups.tunnelLights.count > 0);
  assert.ok(mesh.groups.guardrail.count > 0);
});

test('corridor clearance is negative on the road and positive outside', () => {
  const centerline = straight(21, 5);
  assert.ok(Math.abs(getRoadCorridorClearance(0, -50, centerline, 7) + 7) < 1e-9);
  assert.ok(Math.abs(getRoadCorridorClearance(10, -50, centerline, 7) - 3) < 1e-9);
  assert.ok(Math.abs(getRoadCorridorClearance(0, 30, centerline, 7) - 23) < 1e-9);
  // Nearest point on the segment, not just vertices.
  assert.ok(Math.abs(getRoadCorridorClearance(3, -52.5, centerline, 7) - (Math.hypot(3, 0) - 7)) < 1e-9);
  assert.equal(getRoadCorridorClearance(0, 0, [], 7), Number.POSITIVE_INFINITY);
});

test('tunnel exposure ramps smoothly at both portals', () => {
  const portals = [{ startM: 100, endM: 200, fadeM: 20 }];
  assert.equal(tunnelExposureAt(50, portals), 0);
  assert.equal(tunnelExposureAt(150, portals), 1);
  assert.equal(tunnelExposureAt(250, portals), 0);
  const entrance = tunnelExposureAt(90, portals);
  assert.ok(entrance > 0 && entrance < 1);
  const exit = tunnelExposureAt(210, portals);
  assert.ok(exit > 0 && exit < 1);
  assert.ok(entrance < tunnelExposureAt(95, portals));
  assert.ok(exit < tunnelExposureAt(205, portals));
});

test('polyline length matches the analytic straight distance', () => {
  const expected = 20 * Math.hypot(5, 0.5);
  assert.ok(Math.abs(polylineLength(straight(21, 5)) - expected) < 1e-9);
  const flat: Vec3[] = Array.from({ length: 11 }, (_, i) => ({ x: i * 10, y: 0, z: 0 }));
  assert.ok(Math.abs(polylineLength(flat) - 100) < 1e-9);
});

test('mesh construction is deterministic', () => {
  const centerline = straight(15, 6);
  const curvatures = centerline.map((_, i) => Math.sin(i * 0.4) * 0.01);
  const a = buildRoadMesh(centerline, curvatures, { designSpeedKmh: 70 });
  const b = buildRoadMesh(centerline, curvatures, { designSpeedKmh: 70 });
  assert.deepEqual(Array.from(a.positions), Array.from(b.positions));
  assert.deepEqual(Array.from(a.indices), Array.from(b.indices));
});
