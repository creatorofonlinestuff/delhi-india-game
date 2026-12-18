import test from 'node:test';
import assert from 'node:assert/strict';
import { OSM_ROAD_BUILDER_CONFIG } from '../config';
import {
  buildOsmRoadPlan,
  computeCurvatureSuperelevationRad,
  resolveRoadCrossSection,
  sampleNormalizedPath,
} from './osmRoadBuilder';
import { validateAndNormalizeRouteJson } from './routeSchema';

function buildRichTestRouteRaw() {
  return {
    version: 1,
    source: 'OpenStreetMap synthetic geometry fixture',
    elevation_source: 'Open-DEM fixture',
    total_m: 1400,
    origin: { lat: 28.4065, lon: 77.0319, elev_m: 225 },
    carriageways: [
      {
        id: 'main_corridor',
        name: 'NE-5 / NH-5 Test Corridor',
        direction: 'bidirectional',
        lane_width_m: 3.5,
        points: [
          {
            lat: 28.4065,
            lon: 77.0319,
            s_m: 0,
            heading: 0,
            elev_m: 225,
            highway: 'motorway',
            lanes: 4,
            maxspeed: 120,
          },
          {
            lat: 28.4092,
            lon: 77.0319,
            s_m: 300,
            heading: 0,
            elev_m: 226,
            highway: 'motorway',
            lanes: 4,
            maxspeed: 120,
          },
          {
            lat: 28.4114,
            lon: 77.0332,
            s_m: 580,
            heading: 38,
            elev_m: 234,
            highway: 'trunk',
            lanes: 3,
            maxspeed: 100,
            bridge: true,
          },
          {
            lat: 28.4136,
            lon: 77.0358,
            s_m: 920,
            heading: 52,
            elev_m: 244,
            highway: 'trunk',
            lanes: 3,
            maxspeed: 100,
            bridge: true,
          },
          {
            lat: 28.4158,
            lon: 77.0372,
            s_m: 1200,
            heading: 22,
            elev_m: 252,
            highway: 'primary',
            lanes: 2,
            maxspeed: 60,
            tunnel: true,
          },
          {
            lat: 28.4176,
            lon: 77.0376,
            s_m: 1400,
            heading: 8,
            elev_m: 258,
            highway: 'primary',
            lanes: 2,
            maxspeed: 60,
            tunnel: true,
          },
        ],
      },
    ],
    ramps: [
      {
        id: 'exit_ramp_1',
        name: 'Interchange Loop Slip',
        from_carriageway: 'main_corridor',
        to_carriageway: 'main_corridor',
        interchange_style: 'trumpet',
        points: [
          {
            lat: 28.4092,
            lon: 77.03198,
            s_m: 0,
            heading: 18,
            elev_m: 226,
            highway: 'motorway_link',
            lanes: 1,
            maxspeed: 50,
          },
          {
            lat: 28.4103,
            lon: 77.0329,
            s_m: 155,
            heading: 42,
            elev_m: 230,
            highway: 'motorway_link',
            lanes: 1,
            maxspeed: 50,
          },
          {
            lat: 28.4114,
            lon: 77.0332,
            s_m: 285,
            heading: 38,
            elev_m: 234,
            highway: 'motorway_link',
            lanes: 1,
            maxspeed: 50,
          },
        ],
      },
    ],
    bridges: [
      {
        id: 'bridge_1',
        name: 'Shivalik Viaduct',
        carriageway_id: 'main_corridor',
        start_s_m: 580,
        end_s_m: 920,
      },
    ],
    tunnels: [
      {
        id: 'tunnel_1',
        name: 'Pinjore Ridge Tunnel',
        carriageway_id: 'main_corridor',
        start_s_m: 1200,
        end_s_m: 1400,
      },
    ],
  };
}

test('resolveRoadCrossSection computes dynamic road width and lane markings matching lane count', () => {
  // 1-lane ramp
  const ramp1 = resolveRoadCrossSection(1, 3.5, 'motorway_link', 'forward', true);
  assert.equal(ramp1.roadWidthM, 3.5);
  assert.equal(ramp1.hasCenterMedian, false);
  assert.equal(ramp1.interiorDividerUs.length, 0);
  assert.equal(ramp1.outerEdgeLineUs.length, 2);

  // 2-lane bidirectional mountain highway
  const hill2 = resolveRoadCrossSection(2, 3.5, 'primary', 'bidirectional', false);
  assert.equal(hill2.roadWidthM, 7.0);
  assert.equal(hill2.hasCenterMedian, false);
  assert.equal(hill2.yellowLineUs.length, 2); // double yellow centerline
  assert.equal(hill2.outerEdgeLineUs.length, 2);

  // 3-lane one-way divided expressway carriageway
  const expy3 = resolveRoadCrossSection(3, 3.5, 'motorway', 'forward', false);
  assert.equal(expy3.roadWidthM, 10.5);
  assert.equal(expy3.hasSideMedianEdge, true);
  assert.equal(expy3.interiorDividerUs.length, 2); // 2 dashed lane dividers for 3 lanes
  assert.equal(expy3.yellowLineUs.length, 1);

  // 4-lane bidirectional dual carriageway with center NJ median
  const dual4 = resolveRoadCrossSection(4, 3.5, 'motorway', 'bidirectional', false);
  assert.equal(dual4.roadWidthM, 14.0);
  assert.equal(dual4.hasCenterMedian, true);
  assert.equal(dual4.interiorDividerUs.length, 2); // 1 divider per 2-lane side
  assert.equal(dual4.yellowLineUs.length, 2);
  assert.ok(dual4.leftGuardrailU < dual4.leftShoulderOuterU);
  assert.ok(dual4.rightGuardrailU > dual4.rightShoulderOuterU);
});

test('computeCurvatureSuperelevationRad banks into curves smoothly and stays zero in straight/tunnel sections', () => {
  assert.equal(computeCurvatureSuperelevationRad(0.0001, 100, false), 0);
  assert.equal(computeCurvatureSuperelevationRad(0.01, 100, true), 0);

  const rightTurnBank = computeCurvatureSuperelevationRad(0.004, 100, false);
  const leftTurnBank = computeCurvatureSuperelevationRad(-0.004, 100, false);
  assert.ok(rightTurnBank < 0, 'Right turn must lower +right inner edge');
  assert.ok(leftTurnBank > 0, 'Left turn must raise +right outer edge');

  const capped = computeCurvatureSuperelevationRad(0.25, 120, false);
  assert.ok(
    Math.abs(capped) <= OSM_ROAD_BUILDER_CONFIG.banking.maxBankRad + 1e-6,
    'Banking must respect maxBankRad cap'
  );
});

test('sampleNormalizedPath follows centreline points smoothly with exact endpoints and span boundaries', () => {
  const normalized = validateAndNormalizeRouteJson(buildRichTestRouteRaw());
  const cw = normalized.carriageways[0];
  const sampled = sampleNormalizedPath(cw.points, {
    id: cw.id,
    name: cw.name,
    isRamp: false,
    direction: cw.direction,
    laneWidthM: cw.laneWidthM,
    bridges: normalized.bridges,
    tunnels: normalized.tunnels,
  });

  assert.ok(sampled.samples.length > cw.points.length);
  const first = sampled.samples[0];
  const last = sampled.samples[sampled.samples.length - 1];
  const rawFirst = cw.points[0];
  const rawLast = cw.points[cw.points.length - 1];

  assert.ok(Math.hypot(first.x - rawFirst.x, first.y - rawFirst.y, first.z - rawFirst.z) < 0.01);
  assert.ok(Math.hypot(last.x - rawLast.x, last.y - rawLast.y, last.z - rawLast.z) < 0.01);

  // Exact bridge & tunnel boundary stations must exist in samples for 0-gap joins
  assert.ok(sampled.samples.some((s) => Math.abs(s.sM - 580) < 0.05 && s.bridge));
  assert.ok(sampled.samples.some((s) => Math.abs(s.sM - 920) < 0.05 && s.bridge));
  assert.ok(sampled.samples.some((s) => Math.abs(s.sM - 1200) < 0.05 && s.tunnel));
  assert.ok(sampled.samples.some((s) => Math.abs(s.sM - 1400) < 0.05 && s.tunnel));

  // Verify banking activates on curve and turns off inside tunnel
  const hasCurveBanking = sampled.samples.some((s) => Math.abs(s.bankAngleRad) > 0.005);
  assert.ok(hasCurveBanking);
  const tunnelSamples = sampled.samples.filter((s) => s.tunnel);
  assert.ok(tunnelSamples.length > 5);
  for (const ts of tunnelSamples) {
    assert.equal(ts.bankAngleRad, 0);
  }
});

test('buildOsmRoadPlan reports zero join gaps across segments, bridges, tunnels, and ramp connections', () => {
  const normalized = validateAndNormalizeRouteJson(buildRichTestRouteRaw());
  const plan = buildOsmRoadPlan(normalized);

  assert.equal(plan.paths.length, 2); // 1 carriageway + 1 ramp
  assert.equal(plan.continuity.maxInternalRingGapM, 0);
  assert.equal(plan.continuity.maxSpanBoundaryGapM, 0);
  assert.equal(plan.continuity.maxJoinGapM, 0);
  assert.equal(plan.continuity.bridgeSpanCount, 1);
  assert.equal(plan.continuity.tunnelSpanCount, 1);
  assert.equal(plan.continuity.tunnelsFullyEnclosed, true);
  assert.ok(
    plan.continuity.maxRampJoinGapM < 2.0,
    `Expected tight ramp join gap, got ${plan.continuity.maxRampJoinGapM}`
  );
});

test('buildOsmRoadPlan snaps offset ramp gore endpoints within rampSnapToleranceM to zero gap', () => {
  const raw = buildRichTestRouteRaw();
  // Offset the ramp exit/merge endpoint ~9m laterally outside the right carriageway edge (within 14m tolerance)
  raw.ramps[0].points[raw.ramps[0].points.length - 1] = {
    lat: 28.41122,
    lon: 77.03328,
    s_m: 270,
    heading: 38,
    elev_m: 233.4,
    highway: 'motorway_link',
    lanes: 1,
    maxspeed: 50,
  };
  const normalized = validateAndNormalizeRouteJson(raw);
  const plan = buildOsmRoadPlan(normalized);
  assert.equal(plan.continuity.maxRampJoinGapM, 0);
  assert.equal(plan.continuity.maxJoinGapM, 0);
});

