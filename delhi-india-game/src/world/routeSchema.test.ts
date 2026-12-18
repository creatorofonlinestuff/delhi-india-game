import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCompassBearingDeg,
  evaluateRouteProgress,
  haversineMeters,
  projectGpsToLocalWorld,
  RouteValidationError,
  safeValidateRouteJson,
  shortestHeadingDeltaDeg,
  validateAndNormalizeRouteJson,
} from './routeSchema';

/**
 * Helper to generate an in-memory OSM-style sequence along an accurate geodesic arc
 * for unit testing (no sample route.json file is stored in the repository).
 */
function buildSyntheticOsmPoints(
  steps: Array<{
    deltaM: number;
    bearingDeg: number;
    highway?: string | null;
    ref?: string | null;
    lanes?: number | string | null;
    maxspeed?: number | string | null;
    bridge?: boolean | string | null;
    tunnel?: boolean | string | null;
    destination?: string | null;
    elevM?: number | null;
  }>,
  startLat = 28.4065,
  startLon = 77.0319
) {
  const R = 6_371_000;
  let lat = startLat;
  let lon = startLon;
  let sM = 0;
  const first = steps[0];
  const points = [
    {
      lat,
      lon,
      s_m: 0,
      heading: first.bearingDeg,
      highway: first.highway ?? 'motorway',
      ref: first.ref ?? 'NH 48',
      name: 'Test Highway',
      lanes: first.lanes ?? '4',
      maxspeed: first.maxspeed ?? '100',
      bridge: first.bridge ?? null,
      tunnel: first.tunnel ?? null,
      surface: 'asphalt',
      destination: first.destination ?? null,
      elev_m: first.elevM ?? null,
    },
  ];

  for (let i = 1; i < steps.length; i++) {
    const st = steps[i];
    const brng = (st.bearingDeg * Math.PI) / 180;
    const dLatRad = (st.deltaM * Math.cos(brng)) / R;
    const dLonRad =
      (st.deltaM * Math.sin(brng)) / (R * Math.cos((lat * Math.PI) / 180));
    lat += (dLatRad * 180) / Math.PI;
    lon += (dLonRad * 180) / Math.PI;
    sM += st.deltaM;
    points.push({
      lat: Number(lat.toFixed(7)),
      lon: Number(lon.toFixed(7)),
      s_m: Number(sM.toFixed(2)),
      heading: st.bearingDeg,
      highway: st.highway ?? 'motorway',
      ref: st.ref ?? 'NH 48',
      name: 'Test Highway',
      lanes: st.lanes ?? '4',
      maxspeed: st.maxspeed ?? '100',
      bridge: st.bridge ?? null,
      tunnel: st.tunnel ?? null,
      surface: 'asphalt',
      destination: st.destination ?? null,
      elev_m: st.elevM ?? null,
    });
  }

  return {
    source: 'OpenStreetMap contributors (ODbL)',
    total_m: Number(sM.toFixed(2)),
    points,
  };
}

test('Validates osm_to_route.py flat points schema, lanes, spans, and total length', () => {
  const raw = buildSyntheticOsmPoints([
    { deltaM: 0, bearingDeg: 355, lanes: '4', ref: 'NH 48', destination: 'Delhi;Panipat', elevM: 225 },
    { deltaM: 250, bearingDeg: 2, lanes: '4', ref: 'NH 48', bridge: 'yes', elevM: 229 },
    { deltaM: 250, bearingDeg: 5, lanes: 6, ref: 'NH 48', bridge: 'yes', elevM: 231 },
    { deltaM: 300, bearingDeg: 8, lanes: null, highway: 'trunk', tunnel: true, maxspeed: '60 mph', elevM: 234 },
    { deltaM: 200, bearingDeg: 10, lanes: '3;2', highway: 'trunk', destination: 'Chandigarh|Kasauli', elevM: 236 },
  ]);

  const normalized = validateAndNormalizeRouteJson(raw);
  assert.equal(normalized.format, 'osm_points');
  assert.equal(normalized.carriageways.length, 1);
  assert.equal(normalized.computedTotalM, 1000);
  assert.ok(
    Math.abs(normalized.geodesicTotalM - 1000) < 5,
    `Geodesic length (${normalized.geodesicTotalM.toFixed(2)}m) should match s_m total (1000m)`
  );
  assert.equal(normalized.minLanes, 3);
  assert.equal(normalized.maxLanes, 6);
  assert.equal(normalized.bridges.length, 1);
  assert.equal(normalized.tunnels.length, 1);
  assert.equal(normalized.signs.length, 2);
  assert.deepEqual(normalized.signs[1].destinations, ['Chandigarh', 'Kasauli']);
  assert.equal(normalized.carriageways[0].points[3].maxspeedKmh, 97); // 60 mph -> 97 km/h
});

test('Validates full structured corridor schema with carriageways, ramps, tolls, signs, landmarks, and open DEM profile', () => {
  const mainOsm = buildSyntheticOsmPoints([
    { deltaM: 0, bearingDeg: 0, lanes: 4, ref: 'NH 44', elevM: 230 },
    { deltaM: 300, bearingDeg: 0, lanes: 4, ref: 'NH 44', elevM: 232 },
    { deltaM: 300, bearingDeg: 5, lanes: 6, ref: 'NH 44', bridge: 'viaduct', elevM: 238 },
    { deltaM: 400, bearingDeg: 10, lanes: 4, ref: 'NH 44', elevM: 240 },
  ]);

  const rampOsm = buildSyntheticOsmPoints(
    [
      { deltaM: 0, bearingDeg: 10, lanes: 2, highway: 'motorway_link', elevM: 232 },
      { deltaM: 180, bearingDeg: 35, lanes: 2, highway: 'motorway_link', elevM: 236 },
    ],
    mainOsm.points[1].lat,
    mainOsm.points[1].lon
  );

  const structured = {
    version: 2,
    source: 'OpenStreetMap contributors (ODbL)',
    elevation_source: 'Copernicus DEM GLO-30',
    total_m: 1000,
    carriageways: [
      {
        id: 'nb_main',
        name: 'NH 44 Northbound',
        direction: 'forward',
        highway: 'motorway',
        ref: 'NH 44',
        points: mainOsm.points,
      },
    ],
    ramps: [
      {
        id: 'ramp_e09',
        name: 'Exit E-09 Trumpet Ramp',
        from_carriageway: 'nb_main',
        to_carriageway: 'nb_main',
        interchange_style: 'trumpet',
        points: rampOsm.points,
      },
    ],
    tolls: [
      { id: 'murthal_toll', name: 'Murthal Toll Plaza', carriageway_id: 'nb_main', s_m: 600, lanes: 12 },
    ],
    signs: [
      {
        id: 'gantry_1',
        carriageway_id: 'nb_main',
        s_m: 450,
        ref: 'NH 44',
        destinations: ['Panipat 45', 'Chandigarh 190'],
        gantry: true,
      },
    ],
    landmarks: [
      {
        id: 'lm_1',
        name: 'Murthal Highway Plaza',
        kind: 'service_area',
        lat: mainOsm.points[2].lat,
        lon: mainOsm.points[2].lon,
        s_m: 600,
        elev_m: 238,
      },
    ],
    elevation_profile: [
      { s_m: 0, elev_m: 230 },
      { s_m: 500, elev_m: 236 },
      { s_m: 1000, elev_m: 240 },
    ],
  };

  const normalized = validateAndNormalizeRouteJson(structured);
  assert.equal(normalized.format, 'structured_corridor');
  assert.equal(normalized.elevationSource, 'Copernicus DEM GLO-30');
  assert.equal(normalized.ramps.length, 1);
  assert.equal(normalized.tolls.length, 1);
  assert.equal(normalized.tolls[0].lanes, 12);
  assert.equal(normalized.signs.length, 1);
  assert.equal(normalized.landmarks.length, 1);
  assert.equal(normalized.elevationProfile.length, 3);
});

test('Rejects malformed route.json inputs strictly with actionable validation issues', () => {
  assert.throws(() => validateAndNormalizeRouteJson(null), RouteValidationError);
  assert.throws(() => validateAndNormalizeRouteJson([]), RouteValidationError);

  const valid = buildSyntheticOsmPoints([
    { deltaM: 0, bearingDeg: 0, lanes: 4 },
    { deltaM: 200, bearingDeg: 0, lanes: 4 },
    { deltaM: 200, bearingDeg: 0, lanes: 4 },
  ]);

  // Missing source
  const noSource = { ...valid, source: '  ' };
  assert.equal(safeValidateRouteJson(noSource).ok, false);

  // Too few points
  const tooShort = { ...valid, points: [valid.points[0]] };
  assert.equal(safeValidateRouteJson(tooShort).ok, false);

  // Non-monotonic s_m
  const nonMonotonic = structuredClone(valid);
  nonMonotonic.points[2].s_m = 150;
  const nonMonoRes = safeValidateRouteJson(nonMonotonic);
  assert.equal(nonMonoRes.ok, false);
  if (!nonMonoRes.ok) {
    assert.ok(nonMonoRes.issues.some((i) => i.path.includes('s_m')));
  }

  // Out-of-range latitude & NaN
  const badCoords = structuredClone(valid);
  badCoords.points[1].lat = 122.5;
  assert.equal(safeValidateRouteJson(badCoords).ok, false);

  const nanCoords = structuredClone(valid);
  nanCoords.points[1].lon = Number.NaN;
  assert.equal(safeValidateRouteJson(nanCoords).ok, false);

  // Invalid lanes tag
  const badLanes = structuredClone(valid);
  (badLanes.points[1] as { lanes: unknown }).lanes = 'four-lanes';
  const badLanesRes = safeValidateRouteJson(badLanes);
  assert.equal(badLanesRes.ok, false);
  if (!badLanesRes.ok) {
    assert.ok(badLanesRes.issues.some((i) => i.path.includes('lanes')));
  }

  // Declared total_m mismatch
  const badTotal = { ...valid, total_m: 9999 };
  assert.equal(safeValidateRouteJson(badTotal).ok, false);

  // Discrepant geodesic jump vs s_m
  const teleportJump = structuredClone(valid);
  teleportJump.points[1].lat = 30.8; // ~260km jump while s_m only moved 200m
  assert.equal(safeValidateRouteJson(teleportJump).ok, false);
});

test('Computes heading continuity across 360-deg wrap, catches reversals, and interpolates routeProgress(s)', () => {
  assert.equal(shortestHeadingDeltaDeg(355, 5), 10);
  assert.equal(shortestHeadingDeltaDeg(5, 355), -10);
  assert.equal(shortestHeadingDeltaDeg(10, 190), 180);

  const northBearing = computeCompassBearingDeg(28.4, 77.0, 28.5, 77.0);
  const eastBearing = computeCompassBearingDeg(28.4, 77.0, 28.4, 77.1);
  assert.ok(northBearing < 1 || northBearing > 359, `Expected ~0°, got ${northBearing}`);
  assert.ok(Math.abs(eastBearing - 90) < 1, `Expected ~90°, got ${eastBearing}`);

  // Verify Three.js Y-up local tangent-plane axes: North = -Z, East = +X
  const origin = { lat: 28.4, lon: 77.0, elevM: 225 };
  const northPt = projectGpsToLocalWorld(28.41, 77.0, 235, origin);
  assert.ok(northPt.z < -1000 && Math.abs(northPt.x) < 1e-6 && northPt.y === 10);

  // Test heading wrap interpolation through 355° -> 5°
  const wrapRoute = validateAndNormalizeRouteJson(
    buildSyntheticOsmPoints([
      { deltaM: 0, bearingDeg: 355, lanes: 4, elevM: 200 },
      { deltaM: 200, bearingDeg: 5, lanes: 4, elevM: 210 },
      { deltaM: 200, bearingDeg: 15, lanes: 6, elevM: 220 },
    ])
  );
  assert.ok(wrapRoute.headingStats.maxStepDeltaDeg <= 10.01);
  assert.equal(wrapRoute.headingStats.reversalIndices.length, 0);

  const midFirst = evaluateRouteProgress(wrapRoute, 100);
  assert.ok(
    midFirst.headingDeg < 1 || midFirst.headingDeg > 359,
    `Midpoint between 355° and 5° must wrap through 0°, got ${midFirst.headingDeg}`
  );
  assert.equal(midFirst.remainingM, 300);
  assert.equal(midFirst.progress01, 0.25);
  assert.equal(midFirst.elevM, 205);

  // Detect opposite-direction 180° heading reversal anomaly
  const reversalRaw = buildSyntheticOsmPoints([
    { deltaM: 0, bearingDeg: 10, lanes: 4 },
    { deltaM: 200, bearingDeg: 190, lanes: 4 },
  ]);
  const reversalRoute = validateAndNormalizeRouteJson(reversalRaw);
  assert.deepEqual(reversalRoute.headingStats.reversalIndices, [1]);
});
