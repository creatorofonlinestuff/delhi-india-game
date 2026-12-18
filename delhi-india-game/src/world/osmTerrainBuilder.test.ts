import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCorridorBiome,
  computeCorridorCrossSectionProfile,
  detectWaterChannels,
} from './osmTerrainBuilder';
import { buildOsmRoadPlan } from './osmRoadBuilder';
import { validateAndNormalizeRouteJson } from './routeSchema';

test('classifyCorridorBiome maps Haryana plains, Chandigarh terrace, Shivalik foothills, and Kasauli pine ridge accurately', () => {
  assert.equal(classifyCorridorBiome(225, 0, -500), 'haryana_plains');
  assert.equal(classifyCorridorBiome(339, 10, -2500), 'haryana_plains');
  assert.equal(classifyCorridorBiome(355, -20, -4000), 'chandigarh_terrace');
  assert.equal(classifyCorridorBiome(620, 40, -7000), 'shivalik_foothills');
  assert.equal(classifyCorridorBiome(799, 40, -8000), 'shivalik_foothills');
  assert.equal(classifyCorridorBiome(800, 40, -8200), 'kasauli_pine_ridge');
  assert.equal(classifyCorridorBiome(1420, 120, -10500), 'kasauli_pine_ridge');
});

test('computeCorridorCrossSectionProfile tucks centerline below roadbed on open highway and has monotonically increasing lateral offsets', () => {
  const plains = computeCorridorCrossSectionProfile({
    sM: 120,
    x: 0,
    y: 0,
    z: -120,
    rx: 1,
    rz: 0,
    lanes: 4,
    laneWidthM: 3.5,
    highway: 'motorway',
    direction: 'bidirectional',
    isRamp: false,
    bridge: false,
    tunnel: false,
    bridgeBlend: 0,
    tunnelCoverBlend: 0,
    originElevM: 225,
  });

  assert.equal(plains.biome, 'haryana_plains');
  assert.equal(plains.hasCutBank, false);
  assert.equal(plains.hasRetainingWall, false);
  assert.equal(plains.points.length, 19);

  const centerPt = plains.points.find((p) => Math.abs(p.lateralU) < 0.01);
  assert.ok(centerPt, 'centerline point should exist');
  assert.ok(centerPt.y <= -0.35 && centerPt.y >= -0.45, `centerline should tuck below road deck, got ${centerPt.y}`);

  for (let i = 1; i < plains.points.length; i++) {
    assert.ok(
      plains.points[i].lateralU > plains.points[i - 1].lateralU,
      `lateralU must strictly increase: idx ${i}`
    );
  }
});

test('computeCorridorCrossSectionProfile sculpts uphill cut-bank + V-drain and downhill retaining wall in Kasauli hills', () => {
  // Choose sM where sin(sM * 0.0052 + 0.8) is high so cut/fill intensity triggers cleanly
  const hills = computeCorridorCrossSectionProfile({
    sM: 150,
    x: 240,
    y: 950,
    z: -500,
    rx: 1,
    rz: 0,
    lanes: 2,
    laneWidthM: 3.5,
    highway: 'primary',
    direction: 'bidirectional',
    isRamp: false,
    bridge: false,
    tunnel: false,
    bridgeBlend: 0,
    tunnelCoverBlend: 0,
    originElevM: 225,
  });

  assert.equal(hills.biome, 'kasauli_pine_ridge');
  assert.equal(hills.hasCutBank, true);
  assert.equal(hills.hasVDrain, true);
  assert.equal(hills.hasRetainingWall, true);

  const leftWing = hills.points[0];
  const rightWing = hills.points[hills.points.length - 1];
  const uphillWing = hills.hillSide < 0 ? leftWing : rightWing;
  const downhillWing = hills.hillSide < 0 ? rightWing : leftWing;

  assert.ok(uphillWing.y > 950 + 18, `uphill ridge should rise strongly above road: ${uphillWing.y}`);
  assert.ok(downhillWing.y < 950 - 3, `downhill valley should drop below road: ${downhillWing.y}`);
});

test('computeCorridorCrossSectionProfile carves deep gorge under bridges and arches overburden above tunnel interiors without blocking portal mouths', () => {
  const bridge = computeCorridorCrossSectionProfile({
    sM: 600,
    x: 50,
    y: 420,
    z: -600,
    rx: 1,
    rz: 0,
    lanes: 2,
    laneWidthM: 3.5,
    highway: 'trunk',
    direction: 'bidirectional',
    isRamp: false,
    bridge: true,
    tunnel: false,
    bridgeBlend: 1.0,
    tunnelCoverBlend: 0,
    originElevM: 225,
  });

  assert.equal(bridge.isBridgeGorge, true);
  const brCenter = bridge.points.find((p) => Math.abs(p.lateralU) < 0.01)!;
  assert.ok(brCenter.y <= 420 - 9.5, `bridge gorge floor should carve >= 9.5m below deck: ${brCenter.y}`);

  const tunnelPortal = computeCorridorCrossSectionProfile({
    sM: 900,
    x: 50,
    y: 800,
    z: -900,
    rx: 1,
    rz: 0,
    lanes: 2,
    laneWidthM: 3.5,
    highway: 'primary',
    direction: 'bidirectional',
    isRamp: false,
    bridge: false,
    tunnel: true,
    bridgeBlend: 0,
    tunnelCoverBlend: 0,
    originElevM: 225,
  });
  const portalCenter = tunnelPortal.points.find((p) => Math.abs(p.lateralU) < 0.01)!;
  assert.ok(portalCenter.y <= 800 - 0.35, `tunnel portal entrance must remain open: ${portalCenter.y}`);

  const tunnelMid = computeCorridorCrossSectionProfile({
    sM: 950,
    x: 50,
    y: 805,
    z: -950,
    rx: 1,
    rz: 0,
    lanes: 2,
    laneWidthM: 3.5,
    highway: 'primary',
    direction: 'bidirectional',
    isRamp: false,
    bridge: false,
    tunnel: true,
    bridgeBlend: 0,
    tunnelCoverBlend: 1.0,
    originElevM: 225,
  });
  const midCenter = tunnelMid.points.find((p) => Math.abs(p.lateralU) < 0.01)!;
  assert.ok(midCenter.y <= 805 - 0.35, `tunnel interior floor must stay unobstructed: ${midCenter.y}`);
  assert.ok((tunnelMid.tunnelRoofY ?? 0) >= 805 + 12, `tunnel interior must have ridge overburden above arch: ${tunnelMid.tunnelRoofY}`);
});

test('detectWaterChannels emits river channel beneath OSM bridges and gorge stream in mountain valley', () => {
  const raw = {
    version: 1,
    source: 'OSM synthetic bridge + hill test',
    total_m: 1200,
    origin: { lat: 30.8, lon: 76.95, elev_m: 580 },
    carriageways: [
      {
        id: 'nh5',
        name: 'NH-5 Test',
        direction: 'bidirectional' as const,
        points: [
          { lat: 30.8, lon: 76.95, s_m: 0, heading: 0, elev_m: 580, highway: 'trunk', lanes: 2 },
          { lat: 30.8027, lon: 76.95, s_m: 300, heading: 0, elev_m: 620, highway: 'trunk', lanes: 2, bridge: true },
          { lat: 30.8054, lon: 76.95, s_m: 600, heading: 0, elev_m: 660, highway: 'trunk', lanes: 2, bridge: true },
          { lat: 30.8081, lon: 76.95, s_m: 900, heading: 0, elev_m: 720, highway: 'primary', lanes: 2 },
          { lat: 30.8108, lon: 76.95, s_m: 1200, heading: 0, elev_m: 780, highway: 'primary', lanes: 2 },
        ],
      },
    ],
    bridges: [{ id: 'br1', name: 'Kaushalya Viaduct', carriageway_id: 'nh5', start_s_m: 300, end_s_m: 600 }],
  };

  const normalized = validateAndNormalizeRouteJson(raw);
  const plan = buildOsmRoadPlan(normalized);
  const channels = detectWaterChannels(plan.paths, normalized);

  const bridgeRivers = channels.filter((c) => c.kind === 'bridge_river');
  const gorgeStreams = channels.filter((c) => c.kind === 'gorge_stream');

  assert.equal(bridgeRivers.length, 1);
  assert.ok(bridgeRivers[0].points.length >= 10);
  assert.ok(gorgeStreams.length >= 1, 'should emit mountain gorge stream at >= 520m ASL');
});
