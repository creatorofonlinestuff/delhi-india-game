import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  PAN_NORTH_INDIA_CITIES,
  PAN_NORTH_INDIA_PRESETS,
  computePanRouteSummary,
  evaluateFrenetSerretAt,
  getPanCityById,
  getPanRouteCityPath,
  getRouteStateAtDistance,
  hermiteStep,
  interpolatePanRouteAtU,
  panEdgeWorldPoints,
  panGeoToWorld,
  panPathWorldPolyline,
  panRegionalElevationM,
  panWorldToApproxGeo,
} from './panNorthIndiaRoute';
import { RouteNetwork } from './routeGraph';
import {
  computeRoadBankAngleRad,
  createInitialPlayerState,
  jumpPlayerToSegment,
  stepPlayerVehicle,
  type VehicleConfig,
} from '../sim/vehiclePhysics';
import {
  samplePanTerrainHeightM,
  samplePanTerrainNormal,
} from './terrainBake';

test('all 26 Pan-North India cities have valid schema and normalized 5-axis biome_weights', () => {
  assert.equal(PAN_NORTH_INDIA_CITIES.length, 26);
  for (const city of PAN_NORTH_INDIA_CITIES) {
    assert.ok(city.id.length > 0);
    assert.ok(city.name.length > 0);
    assert.ok(city.lat > 20 && city.lat < 36);
    assert.ok(city.lon > 70 && city.lon < 85);
    assert.ok(city.elevation_m >= 50 && city.elevation_m <= 4000);
    assert.ok(city.road_lanes >= 1 && city.road_lanes <= 12);
    assert.ok(city.curvature_factor >= 0 && city.curvature_factor <= 1);
    const sum =
      city.biome_weights.urban +
      city.biome_weights.plains +
      city.biome_weights.aravalli_desert +
      city.biome_weights.shivalik_foothills +
      city.biome_weights.high_himalaya;
    assert.ok(Math.abs(sum - 1.0) < 0.02, `${city.id} weights sum=${sum}`);
  }
  assert.equal(PAN_NORTH_INDIA_PRESETS.length, 11);
});

test('preset subtitles match logical Dijkstra waypoint paths with no zig-zag detours', () => {
  for (const preset of PAN_NORTH_INDIA_PRESETS) {
    const path = getPanRouteCityPath(preset.startId, preset.endId)
      .map((city) => city.name)
      .join(' → ');
    assert.equal(preset.subtitle, path, `${preset.label} subtitle must match routed cities`);
  }
  assert.deepEqual(
    getPanRouteCityPath('jaipur', 'kasauli').map((city) => city.id),
    ['jaipur', 'gurugram', 'delhi', 'karnal', 'chandigarh', 'kasauli']
  );
  assert.deepEqual(
    getPanRouteCityPath('rishikesh', 'mussoorie').map((city) => city.id),
    ['rishikesh', 'mussoorie']
  );
});

test('route planner includes the five direct North India road-trip profiles', () => {
  const routes = new Set(PAN_NORTH_INDIA_PRESETS.map((preset) => `${preset.startId}:${preset.endId}`));
  for (const route of [
    'gurugram:kasauli',
    'gurugram:shimla',
    'delhi:manali',
    'delhi:amritsar',
    'gurugram:jaipur',
  ]) {
    assert.ok(routes.has(route), `missing route preset ${route}`);
  }
});

test('canonical Gurugram -> Kasauli summary matches canonical corridor totals', () => {
  const plan = computePanRouteSummary('gurugram', 'kasauli', 7);
  assert.equal(plan.isCanonicalGurugramKasauli, true);
  assert.equal(plan.roadKm, 397.5);
  assert.equal(plan.elevationGainM, 1335);
  assert.equal(plan.peakElevationM, 1820);
});

test('getRouteStateAtDistance exposes route identity, monotonic plains, hill gradient, and distinct biomes', () => {
  const start = getRouteStateAtDistance('gurugram:kasauli', 0);
  assert.equal(start.routeId, 'gurugram:kasauli');
  assert.equal(start.distanceKm, 0);
  assert.equal(start.start.id, 'gurugram');
  assert.equal(start.end.id, 'kasauli');

  const plains = getRouteStateAtDistance('gurugram:kasauli', 20);
  assert.ok(Math.abs(plains.gradientPct) < 1.2, `plains grade ${plains.gradientPct}`);

  const hill = getRouteStateAtDistance('gurugram:kasauli', start.totalKm * 0.92);
  assert.ok(hill.gradientPct > 1, `hill grade ${hill.gradientPct}`);

  const jaipurStart = getRouteStateAtDistance('gurugram:jaipur', 0);
  const desert = getRouteStateAtDistance('gurugram:jaipur', jaipurStart.totalKm * 0.75);
  assert.ok(desert.sample.biomeWeights.aravalli_desert > 0.2);
  assert.notEqual(desert.sample.dominantBiome, hill.sample.dominantBiome);
});

test('pan alternate Y-branch reports its own destination and remaining km', () => {
  const plan = computePanRouteSummary('jaipur', 'kasauli', 7);
  const network = new RouteNetwork(plan);
  assert.ok(plan.alternateEnd);
  assert.equal(network.getPanDestination('pan_leg_4_alt')?.id, plan.alternateEnd.id);
  const remaining = network.getPanRemainingKm('pan_leg_4_alt', 0.5);
  assert.ok(remaining !== null && remaining >= 0);
});

test('different route selections rebuild distinct spawn coordinates and terrain identities', () => {
  const manaliNet = new RouteNetwork(computePanRouteSummary('delhi', 'manali', 7));
  const jaipurNet = new RouteNetwork(computePanRouteSummary('delhi', 'jaipur', 7));
  const manaliState = createInitialPlayerState(manaliNet);
  const jaipurState = createInitialPlayerState(jaipurNet);
  assert.notEqual(
    `${manaliState.worldPosition.x.toFixed(1)},${manaliState.worldPosition.z.toFixed(1)}`,
    `${jaipurState.worldPosition.x.toFixed(1)},${jaipurState.worldPosition.z.toFixed(1)}`
  );
  assert.notEqual(manaliState.gps.elevationM, jaipurState.gps.elevationM);
  assert.notEqual(
    manaliNet.customPanPlan?.corridorHeadline,
    jaipurNet.customPanPlan?.corridorHeadline
  );
  const manaliMid = manaliNet.sampleAtS(
    'pan_leg_2',
    manaliNet.getSegment('pan_leg_2').worldLength * 0.5
  );
  const jaipurMid = jaipurNet.sampleAtS(
    'pan_leg_2',
    jaipurNet.getSegment('pan_leg_2').worldLength * 0.5
  );
  assert.notEqual(
    manaliNet
      .getApproximateTerrainHeight(
        manaliMid.position.x + manaliMid.right.x * 400,
        manaliMid.position.z + manaliMid.right.z * 400
      )
      .toFixed(1),
    jaipurNet
      .getApproximateTerrainHeight(
        jaipurMid.position.x + jaipurMid.right.x * 400,
        jaipurMid.position.z + jaipurMid.right.z * 400
      )
      .toFixed(1)
  );
});

test('Pan-North map is ONE immutable map: every drive is only a path over shared edges', () => {
  const edge = panEdgeWorldPoints('delhi', 'karnal');
  assert.deepEqual(panEdgeWorldPoints('delhi', 'karnal'), edge);
  assert.deepEqual(panEdgeWorldPoints('karnal', 'delhi'), edge.slice().reverse());

  const containsSeq = (haystack: number[][], needle: number[][]) => {
    outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (haystack[i + j][0] !== needle[j][0] || haystack[i + j][1] !== needle[j][1] || haystack[i + j][2] !== needle[j][2]) continue outer;
      }
      return true;
    }
    return false;
  };

  // Gurugram -> Kasauli and Gurugram -> Shimla share the Delhi-Karnal corridor.
  const corridorA = panPathWorldPolyline(['gurugram', 'delhi', 'karnal', 'chandigarh', 'kasauli']);
  const corridorB = panPathWorldPolyline(['gurugram', 'delhi', 'karnal', 'chandigarh', 'shimla']);
  assert.ok(containsSeq(corridorA, edge));
  assert.ok(containsSeq(corridorB, edge));

  // Legs tile the global path polyline exactly, so no drive invents geometry.
  const plan = computePanRouteSummary('delhi', 'manali', 7);
  const stitched: [number, number, number][] = [];
  for (const seg of plan.segments.slice(0, 4)) {
    for (const p of seg.points) {
      const last = stitched[stitched.length - 1];
      if (last && last[0] === p[0] && last[1] === p[1] && last[2] === p[2]) continue;
      stitched.push(p);
    }
  }
  const global = panPathWorldPolyline(getPanRouteCityPath('delhi', 'manali').map((c) => c.id));
  assert.deepEqual(stitched, global);

  // One projection for cities, terrain and GPS: a point always lands in the same place.
  const shimla = getPanCityById('shimla');
  const [x, , z] = panGeoToWorld(shimla.lat, shimla.lon, shimla.elevation_m);
  const back = panWorldToApproxGeo(x, z);
  assert.ok(Math.abs(back.lat - shimla.lat) < 1e-6);
  assert.ok(Math.abs(back.lon - shimla.lon) < 1e-6);
});

test('hermiteStep C1 smooth curve matches boundaries and mid-point', () => {
  assert.equal(hermiteStep(-0.5), 0);
  assert.equal(hermiteStep(0), 0);
  assert.equal(hermiteStep(0.5), 0.5);
  assert.equal(hermiteStep(1), 1);
  assert.equal(hermiteStep(1.5), 1);
  assert.ok(hermiteStep(0.25) < 0.25);
  assert.ok(hermiteStep(0.75) > 0.75);
});

test('interpolatePanRouteAtU transitions seamlessly across Jaipur -> Udaipur and Chandigarh -> Manali', () => {
  const jaipur = getPanCityById('jaipur');
  const udaipur = getPanCityById('udaipur');
  const s0 = interpolatePanRouteAtU(jaipur, udaipur, 0);
  const sMid = interpolatePanRouteAtU(jaipur, udaipur, 0.5);
  const s1 = interpolatePanRouteAtU(jaipur, udaipur, 1);
  assert.ok(s0.biomeWeights.aravalli_desert >= 0.45);
  assert.equal(sMid.dominantBiome, 'aravalli_desert');
  assert.equal(s1.dominantBiome, 'aravalli_desert');
  assert.ok(s1.elevationM >= 550);

  const chd = getPanCityById('chandigarh');
  const manali = getPanCityById('manali');
  const m0 = interpolatePanRouteAtU(chd, manali, 0);
  const m1 = interpolatePanRouteAtU(chd, manali, 1);
  assert.ok(m1.elevationM > m0.elevationM + 1400);
  assert.equal(m1.dominantBiome, 'high_himalaya');
  assert.ok(m1.roadWidthM < m0.roadWidthM);
});

test('evaluateFrenetSerretAt produces orthonormal triad and bounded superelevation bank', () => {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(20, 4, -80),
    new THREE.Vector3(-45, 10, -180),
    new THREE.Vector3(35, 18, -280),
  ]);
  const frame = evaluateFrenetSerretAt(curve, 0.45, 2.8);
  assert.ok(Math.abs(frame.tangent.length() - 1) < 1e-4);
  assert.ok(Math.abs(frame.normal.length() - 1) < 1e-4);
  assert.ok(Math.abs(frame.binormal.length() - 1) < 1e-4);
  assert.ok(Math.abs(frame.tangent.dot(frame.normal)) < 1e-4);
  assert.ok(Math.abs(frame.tangent.dot(frame.binormal)) < 1e-4);
  assert.ok(Math.abs(frame.superelevationRad) <= 0.14);
  assert.ok(Math.abs(frame.curvatureKappa) > 0.001);
});

test('custom RouteNetwork builds continuous 4-leg route, drives physics, and triggers pan_custom arrival', () => {
  const plan = computePanRouteSummary('gurugram', 'leh', 8);
  assert.equal(plan.isCanonicalGurugramKasauli, false);
  assert.equal(plan.segments.length, 4);
  assert.ok(plan.segments.every((seg) => seg.points.length >= 12));
  assert.ok(plan.geodesicKm > 550);
  assert.ok(plan.roadKm > plan.geodesicKm);
  assert.ok(plan.peakElevationM >= 3500);

  const network = new RouteNetwork(plan);
  assert.equal(network.isCustomPanRoute, true);
  assert.equal(network.startSegmentId, 'pan_leg_1');

  const player = createInitialPlayerState(network);
  assert.equal(player.segmentId, 'pan_leg_1');
  assert.ok(player.gps.elevationM >= 200 && player.gps.elevationM <= 260);

  const config: VehicleConfig = {
    speedLimitEnforced: false,
    customMaxSpeedKmh: 120,
    weatherMode: 'auto',
    timeOfDay: 'day',
    hillVisibility: 'auto',
    destinationId: 'kasauli_ridge',
  };

  for (let i = 0; i < 180; i++) {
    stepPlayerVehicle(
      network,
      player,
      { throttle: true, brake: false, steerLeft: false, steerRight: false, handbrake: false },
      config,
      1 / 60
    );
  }
  assert.ok(player.speedKmh > 25);
  assert.equal(player.arrivedAtDestination, false);

  const leg4 = network.getSegment('pan_leg_4');
  const bankMid = computeRoadBankAngleRad(leg4, leg4.worldLength * 0.5);
  assert.ok(Number.isFinite(bankMid));

  jumpPlayerToSegment(network, player, 'pan_leg_4', 0.96, plan.roadKm * 0.97, 1);
  for (let i = 0; i < 90; i++) {
    stepPlayerVehicle(
      network,
      player,
      { throttle: true, brake: false, steerLeft: false, steerRight: false, handbrake: false },
      config,
      1 / 60
    );
    if (player.arrivedAtDestination) break;
  }
  assert.equal(player.arrivedAtDestination, true);
  assert.equal(player.destinationReached, 'pan_custom');
});

test('panRegionalElevationM rebuilds the real North India elevation field from surveyed city data', () => {
  const cityField = (id: string) => {
    const c = getPanCityById(id);
    return panRegionalElevationM((c.lon - 77.0) * 3000, (30.0 - c.lat) * 800);
  };
  for (const id of ['delhi', 'chandigarh', 'shimla', 'leh']) {
    const c = getPanCityById(id);
    assert.ok(
      Math.abs(cityField(id) - c.elevation_m) < 90,
      `${id} field ${cityField(id).toFixed(0)}m should track surveyed ${c.elevation_m}m`
    );
  }
  assert.ok(cityField('leh') > cityField('shimla'));
  assert.ok(cityField('shimla') > cityField('chandigarh'));
  assert.ok(cityField('chandigarh') > cityField('delhi'));

  const jaipur = getPanCityById('jaipur');
  const geo = panWorldToApproxGeo((jaipur.lon - 77.0) * 3000, (30.0 - jaipur.lat) * 800);
  assert.ok(Math.abs(geo.lat - jaipur.lat) < 1e-6);
  assert.ok(Math.abs(geo.lon - jaipur.lon) < 1e-6);
});

test('samplePanTerrainHeightM & samplePanTerrainNormal compute finite multivariable heights and unit normals', () => {
  const sampleFn = (x: number, z: number) => samplePanTerrainHeightM(x, z, 65, 0.3, 0.65, 0.2);
  const h0 = sampleFn(120, -4200);
  const { normal, slope } = samplePanTerrainNormal(sampleFn, 120, -4200, 4);
  assert.ok(Number.isFinite(h0));
  const normLen = Math.hypot(normal.x, normal.y, normal.z);
  assert.ok(Math.abs(normLen - 1) < 1e-4);
  assert.ok(normal.y > 0 && normal.y <= 1);
  assert.ok(slope >= 0);
});
