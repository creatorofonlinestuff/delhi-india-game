import test from 'node:test';
import assert from 'node:assert/strict';
import {
  angleDelta,
  junctionTangentLine,
  orientJunctionTangent,
  polylineEndHeading,
  quinticHermiteDerivative,
  quinticHermitePoint,
  quinticHermiteSecondDerivative,
  type Vec2,
} from './junctionContinuity';

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

test('junction tangent line follows the dominant incident link orientation', () => {
  const straight = junctionTangentLine([0, 0], [
    [-100, 0],
    [100, 0],
  ]);
  assert.ok(Math.abs(Math.abs(straight[0]) - 1) < 1e-9);
  assert.ok(Math.abs(straight[1]) < 1e-9);

  const corner = junctionTangentLine([0, 0], [
    [0, -100],
    [100, 0],
  ]);
  assert.ok(close(Math.abs(corner[0]), Math.SQRT1_2, 1e-9));
  assert.ok(close(Math.abs(corner[1]), Math.SQRT1_2, 1e-9));
});

test('per-edge tangent orientation follows the travel chord', () => {
  const line: Vec2 = [1, 0];
  const forward = orientJunctionTangent(line, [0, 0], [50, 0]);
  const backward = orientJunctionTangent(line, [50, 0], [0, 0]);
  assert.ok(forward[0] > 0);
  assert.ok(backward[0] < 0);
  assert.ok(close(forward[0], -backward[0], 1e-12));
});

test('quintic Hermite reproduces endpoint position, tangent and curvature', () => {
  const input = {
    p0: [10, -20] as Vec2,
    p1: [140, 60] as Vec2,
    t0: [0.6, 0.8] as Vec2,
    t1: [0.8, -0.6] as Vec2,
    k0: [0.002, -0.001] as Vec2,
    k1: [-0.0015, 0.001] as Vec2,
    length: 150,
    u: 0,
  };
  const start = quinticHermitePoint(input);
  assert.ok(close(start[0], input.p0[0], 1e-9));
  assert.ok(close(start[1], input.p0[1], 1e-9));
  const d0 = quinticHermiteDerivative(input);
  assert.ok(close(d0[0] / input.length, input.t0[0], 1e-9));
  assert.ok(close(d0[1] / input.length, input.t0[1], 1e-9));
  const s0 = quinticHermiteSecondDerivative(input);
  assert.ok(close(s0[0] / (input.length * input.length), input.k0[0], 1e-9));
  assert.ok(close(s0[1] / (input.length * input.length), input.k0[1], 1e-9));

  const end = { ...input, u: 1 };
  const endPoint = quinticHermitePoint(end);
  assert.ok(close(endPoint[0], input.p1[0], 1e-8));
  assert.ok(close(endPoint[1], input.p1[1], 1e-8));
  const d1 = quinticHermiteDerivative(end);
  assert.ok(close(d1[0] / input.length, input.t1[0], 1e-8));
  assert.ok(close(d1[1] / input.length, input.t1[1], 1e-8));
  const s1 = quinticHermiteSecondDerivative(end);
  assert.ok(close(s1[0] / (input.length * input.length), input.k1[0], 1e-8));
  assert.ok(close(s1[1] / (input.length * input.length), input.k1[1], 1e-8));
});

test('two edges sharing a through junction are C1/C2 matched in the junction frame', () => {
  const junction: Vec2 = [100, 0];
  const a: Vec2 = [0, 0];
  const b: Vec2 = [205, 24];
  const line = junctionTangentLine(junction, [a, b]);

  const incoming = {
    p0: a,
    p1: junction,
    t0: orientJunctionTangent(line, a, junction),
    t1: orientJunctionTangent(line, a, junction),
    k0: [0, 0] as Vec2,
    k1: [0, 0] as Vec2,
    length: Math.hypot(junction[0] - a[0], junction[1] - a[1]),
  };
  const outgoing = {
    p0: junction,
    p1: b,
    t0: orientJunctionTangent(line, junction, b),
    t1: orientJunctionTangent(line, junction, b),
    k0: [0, 0] as Vec2,
    k1: [0, 0] as Vec2,
    length: Math.hypot(b[0] - junction[0], b[1] - junction[1]),
  };

  const inEnd = quinticHermiteDerivative({ ...incoming, u: 1 });
  const outStart = quinticHermiteDerivative({ ...outgoing, u: 0 });
  const inHeading = Math.atan2(inEnd[1], inEnd[0]);
  const outHeading = Math.atan2(outStart[1], outStart[0]);
  assert.ok(Math.abs(angleDelta(inHeading, outHeading)) < 1e-9, 'tangents must match at the node');

  const inCurv = quinticHermiteSecondDerivative({ ...incoming, u: 1 });
  const outCurv = quinticHermiteSecondDerivative({ ...outgoing, u: 0 });
  assert.ok(close(inCurv[0] / incoming.length ** 2, outCurv[0] / outgoing.length ** 2, 1e-9));
  assert.ok(close(inCurv[1] / incoming.length ** 2, outCurv[1] / outgoing.length ** 2, 1e-9));
});

test('polyline heading helpers and angle wrap are stable', () => {
  const points: Vec2[] = [
    [0, 0],
    [10, 0],
    [20, 0],
    [20, 10],
  ];
  assert.ok(close(polylineEndHeading(points, true, 2), 0, 1e-9));
  assert.ok(close(polylineEndHeading(points, false, 1), Math.PI / 2, 1e-9));
  assert.ok(close(angleDelta(Math.PI - 0.1, -Math.PI + 0.1), 0.2, 1e-9));
  assert.ok(close(angleDelta(0.2, 0.1), -0.1, 1e-9));
});
