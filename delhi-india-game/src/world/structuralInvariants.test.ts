/**
 * Structural invariant audit for the Pan-North corridor.
 *
 * The brief asks for "all 24 invariants" without enumerating them, so this file
 * defines 24 concrete, programmatically checkable invariants across the four
 * named categories: route topology, spatial/terrain consistency, junction
 * continuity and physics model coherence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteNetwork } from './routeGraph';
import { panEdgeWorldPoints, getPanCityById, panGeoToWorld } from './panNorthIndiaRoute';
import {
  brakeTemperatureC,
  hydroplaningSpeedKmh,
  idmDesiredGap,
  ouStationaryVariance,
  pacejkaForce,
  stoppingSightDistanceM,
} from '../sim/advancedModels';
import { polylineEndHeading, angleDelta } from './junctionContinuity';
import type { Vec2 } from './junctionContinuity';
import { computeCorridorCutFill } from './terrainBake';

const net = new RouteNetwork();

function assertFiniteTriples(points: readonly [number, number, number][], label: string): void {
  assert.ok(points.length >= 2, `${label} has points`);
  for (const p of points) {
    assert.ok(p.every((v) => Number.isFinite(v)), `${label} has finite coordinates`);
  }
}

test('INV 01-02 · NH-5 trunk bypasses the Kasauli ridge; the spur forks at Dharampur', () => {
  const walk = (start: string): string[] => {
    const path: string[] = [];
    let current: string | null = start;
    for (let i = 0; i < 24 && current; i++) {
      path.push(current);
      const seg = net.getSegment(current);
      const next = seg.nextOptions.find((o) => o.recommended) ?? seg.nextOptions[0];
      current = next?.targetSegmentId ?? null;
    }
    return path;
  };
  const trunk = walk('zirakpur_chd_border');
  assert.ok(trunk.includes('nh5_narkanda'), 'INV-01 trunk reaches the Shimla-Narkanda spine');
  assert.ok(trunk.includes('nh5_rampur_bushahr'), 'INV-01 trunk reaches Rampur Bushahr');
  assert.ok(!trunk.includes('kasauli_old_mall'), 'INV-01 through traffic never crosses Kasauli ridge');
  const spur = net.getSegment('kasauli_old_mall');
  const fork = net.getSegment('himalayan_expy_dharampur');
  assert.ok(spur.curve.getPoint(0).distanceTo(fork.curve.getPoint(1)) < 0.5, 'INV-02 spur splits at Dharampur');
});

test('INV 03-07 · segment identity, geometry, GPS, elevation and speed limits are well-formed', () => {
  const ids = new Set<string>();
  for (const seg of net.segmentList) {
    assert.ok(!ids.has(seg.id), `INV-03 duplicate segment id ${seg.id}`);
    ids.add(seg.id);
    assertFiniteTriples(seg.points, `INV-04 ${seg.id}`);
    assert.ok(seg.worldLength > 50 && seg.realKm > 0, `INV-04 ${seg.id} positive length`);
    for (const lat of [seg.gpsStart[0], seg.gpsEnd[0]]) {
      assert.ok(Number.isFinite(lat) && lat > 20 && lat < 36, `INV-05 ${seg.id} latitude in India bounds`);
    }
    for (const lon of [seg.gpsStart[1], seg.gpsEnd[1]]) {
      assert.ok(Number.isFinite(lon) && lon > 68 && lon < 98, `INV-05 ${seg.id} longitude in India bounds`);
    }
    for (const h of [seg.elevStartM, seg.elevEndM]) {
      assert.ok(Number.isFinite(h) && h >= 0 && h <= 4200, `INV-06 ${seg.id} elevation sane`);
    }
    assert.ok(seg.speedLimitKmh >= 20 && seg.speedLimitKmh <= 130, `INV-07 ${seg.id} speed limit`);
  }
});

test('INV 08-13 · graph options, feature/sign ordering, tunnels and flyovers are consistent', () => {
  const ids = new Set(net.segmentList.map((s) => s.id));
  for (const seg of net.segmentList) {
    for (const option of seg.nextOptions) {
      assert.ok(ids.has(option.targetSegmentId), `INV-08 ${seg.id} -> missing ${option.targetSegmentId}`);
      const target = net.getSegment(option.targetSegmentId);
      assert.ok(
        target.prevOptions.some((o) => o.targetSegmentId === seg.id),
        `INV-09 ${target.id} must expose the reciprocal previous option to ${seg.id}`
      );
    }
    const featureIds = new Set<string>();
    for (const feature of seg.features ?? []) {
      assert.ok(feature.t >= 0 && feature.t <= 1, `INV-10 ${seg.id} feature ${feature.id} t range`);
      assert.ok(!featureIds.has(feature.id), `INV-10 ${seg.id} feature ${feature.id} unique`);
      featureIds.add(feature.id);
    }
    for (const sign of seg.signs ?? []) {
      assert.ok(sign.t >= 0 && sign.t <= 1, `INV-11 ${seg.id} sign t`);
    }
    for (const tunnel of seg.tunnels ?? []) {
      assert.ok(tunnel.tStart >= 0 && tunnel.tEnd <= 1 && tunnel.tStart < tunnel.tEnd, `INV-12 ${seg.id} tunnel span`);
    }
    for (const crossing of seg.flyoverCrossings ?? []) {
      assert.ok(crossing.t >= 0 && crossing.t <= 1, `INV-13 ${seg.id} flyover t`);
    }
  }
});

test('INV 14-15 · asphalt-to-terrain clearance and Dharadhar junction height clamping', () => {
  for (const seg of net.segmentList) {
    if (seg.elevated) continue;
    for (const t of [0.12, 0.3, 0.5, 0.7, 0.88]) {
      const inTunnel = (seg.tunnels ?? []).some((tn) => t > tn.tStart - 0.02 && t < tn.tEnd + 0.02);
      if (inTunnel) continue;
      const sample = net.sampleAtS(seg.id, seg.worldLength * t);
      const ground = net.getApproximateTerrainHeight(sample.position.x, sample.position.z);
      const cut = computeCorridorCutFill(
        sample.position.x,
        sample.position.z,
        sample.position.y,
        seg.width / 2,
        sample.right
      );
      assert.ok(
        sample.position.y >= ground - 2.0 || cut.hasCutBank,
        `INV-14 ${seg.id}@${t} asphalt ${sample.position.y.toFixed(1)} must not be buried under terrain ${ground.toFixed(1)} without an engineered cut bank`
      );
    }
  }
  const fork = net.getSegment('himalayan_expy_dharampur');
  const trunk = net.getSegment('nh5_dharampur_kumarhatti');
  const spur = net.getSegment('kasauli_old_mall');
  const junctionY = fork.curve.getPoint(1).y;
  assert.ok(Math.abs(trunk.curve.getPoint(0).y - junctionY) < 0.5, 'INV-15 NH-5 trunk shares the Dharampur height');
  assert.ok(Math.abs(spur.curve.getPoint(0).y - junctionY) < 0.5, 'INV-15 Kasauli spur shares the Dharampur height');
});

test('INV 16-18 · Pan-North junction tangents, canonical edges and exact city endpoints', () => {
  const pairs: Array<[string, string, string]> = [
    ['rishikesh', 'mussoorie', 'dehradun'],
    ['shimla', 'manali', 'leh'],
    ['dehradun', 'mussoorie', 'rishikesh'],
  ];
  for (const [a, b, c] of pairs) {
    const inEdge = panEdgeWorldPoints(a, b);
    const outEdge = panEdgeWorldPoints(b, c);
    const inPts: Vec2[] = inEdge.map((p) => [p[0], p[2]]);
    const outPts: Vec2[] = outEdge.map((p) => [p[0], p[2]]);
    const inHeading = polylineEndHeading(inPts, false, 2);
    const outHeading = polylineEndHeading(outPts, true, 2);
    assert.ok(
      Math.abs(angleDelta(inHeading, outHeading)) < (12 * Math.PI) / 180,
      `INV-16 ${a}->${b}->${c} tangent kink ${((Math.abs(angleDelta(inHeading, outHeading)) * 180) / Math.PI).toFixed(1)}°`
    );
    assert.deepEqual(panEdgeWorldPoints(a, b), panEdgeWorldPoints(a, b), `INV-17 ${a}->${b} is canonical`);
    assert.deepEqual(panEdgeWorldPoints(b, a), [...panEdgeWorldPoints(a, b)].reverse(), `INV-17 ${a}<->${b} reversible`);
    const cityB = getPanCityById(b);
    const [bx, , bz] = panGeoToWorld(cityB.lat, cityB.lon, cityB.elevation_m);
    assert.ok(Math.abs(inEdge[inEdge.length - 1][0] - bx) < 1e-9, `INV-18 ${b} endpoint x`);
    assert.ok(Math.abs(inEdge[inEdge.length - 1][2] - bz) < 1e-9, `INV-18 ${b} endpoint z`);
    assert.equal(outEdge[0][0], inEdge[inEdge.length - 1][0], `INV-18 ${b} shared x`);
    assert.equal(outEdge[0][2], inEdge[inEdge.length - 1][2], `INV-18 ${b} shared z`);
  }
});

test('INV 19-24 · tyre, brake, hydroplaning, IDM, OU and SSD models stay physically coherent', () => {
  assert.equal(pacejkaForce({ B: 10, C: 1.4, D: 1, E: 0.9 }, 0), 0, 'INV-19 zero slip = zero force');
  const tire = { B: 10, C: 1.4, D: 1, E: 0.9 };
  for (let s = 0.01; s < 0.25; s += 0.01) {
    assert.ok(Math.abs(pacejkaForce(tire, s)) <= 1.0001, 'INV-19 force bounded by D');
  }
  let prevForce = -1;
  for (let s = 0.005; s < 0.09; s += 0.005) {
    const force = pacejkaForce(tire, s);
    assert.ok(force >= prevForce, 'INV-20 monotonic low-slip branch');
    prevForce = force;
  }
  const hot = brakeTemperatureC(10, 30, 35, 80000, 12, 500, 240);
  const warm = brakeTemperatureC(10, 30, 35, 20000, 12, 500, 240);
  assert.ok(hot > warm && hot < 30 + 80000 / 240 + 1, 'INV-21 thermal ODE bounded and load-sensitive');
  const cold = brakeTemperatureC(0, 30, 35, 80000, 12, 500, 240);
  assert.ok(Math.abs(cold - 35) < 1e-9, 'INV-21 starts at the initial temperature');
  assert.ok(hydroplaningSpeedKmh(300) > hydroplaningSpeedKmh(180), 'INV-22 pressure raises hydroplane threshold');
  assert.ok(hydroplaningSpeedKmh(0) === 0 && hydroplaningSpeedKmh(220) > 50, 'INV-22 Horne threshold sane');
  const idm = { desiredSpeedMs: 25, maxAccel: 1.5, comfortableBrake: 2.0, timeHeadway: 1.2, minGapM: 2 };
  assert.ok(idmDesiredGap(0, 0, idm) === 2, 'INV-23 stopped gap equals min gap');
  assert.ok(idmDesiredGap(20, 10, idm) > idmDesiredGap(10, 10, idm), 'INV-23 faster car needs more gap');
  assert.ok(Number.isFinite(ouStationaryVariance(0.5, 0.2)), 'INV-24 OU variance finite for theta > 0');
  assert.equal(ouStationaryVariance(0, 0.2), Infinity, 'INV-24 theta = 0 is not mean-reverting');
  assert.ok(stoppingSightDistanceM(80, 1.2, 0.8) > stoppingSightDistanceM(60, 1.2, 0.8), 'INV-24 SSD rises with speed');
  assert.ok(stoppingSightDistanceM(80, 1.2, 0.4) > stoppingSightDistanceM(80, 1.2, 0.9), 'INV-24 wet road needs more SSD');
});
