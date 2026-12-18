import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOsmRoadPlan } from './osmRoadBuilder';
import {
  buildOsmSignPlan,
  formatSignDistanceText,
  isExpresswayClass,
} from './osmSignBuilder';
import { RawOsmRoutePoint, safeValidateRouteJson } from './routeSchema';

const ORIGIN_LAT = 28.45;
const ORIGIN_LON = 77.02;
const METERS_PER_DEG_LAT = 111320;
const METERS_PER_DEG_LON = 111320 * Math.cos((ORIGIN_LAT * Math.PI) / 180);

function metersToLatLon(eastX: number, northDistM: number): { lat: number; lon: number } {
  return {
    lat: ORIGIN_LAT + northDistM / METERS_PER_DEG_LAT,
    lon: ORIGIN_LON + eastX / METERS_PER_DEG_LON,
  };
}

function buildMultiCorridorSignFixture() {
  // 1. Northbound 4-lane NE-5 expressway (0 -> 900 m) with exit ramp at 650 m & toll at 820 m
  const ne5Points: RawOsmRoutePoint[] = [];
  for (let i = 0; i <= 18; i++) {
    const sM = i * 50;
    const { lat, lon } = metersToLatLon(0, sM);
    ne5Points.push({
      lat,
      lon,
      s_m: sM,
      heading: 0,
      elev_m: 225,
      highway: 'motorway',
      lanes: 4,
      maxspeed: i < 12 ? 120 : 100,
      ref: 'NE-5',
      name: 'Delhi-Katra Expressway',
      ...(i === 6 ? { destination: 'Ambala;KMP Interchange' } : {}),
    });
  }

  // 2. Curved & graded NH-5 highway + tunnel + hill curve (900 m -> 2100 m)
  const nh5Points: RawOsmRoutePoint[] = [];
  let curNorth = 900;
  let curEast = 0;
  let curSM = 0;
  for (let i = 0; i <= 24; i++) {
    let headingDeg = 0;
    if (i >= 8 && i <= 18) {
      headingDeg = ((i - 8) / 10) * 68;
    } else if (i > 18) {
      headingDeg = 68;
    }
    if (i > 0) {
      const rad = (headingDeg * Math.PI) / 180;
      curEast += Math.sin(rad) * 50;
      curNorth += Math.cos(rad) * 50;
      curSM += 50;
    }
    const { lat, lon } = metersToLatLon(curEast, curNorth);
    nh5Points.push({
      lat,
      lon,
      s_m: curSM,
      heading: headingDeg,
      elev_m: 225 + i * 2.5,
      highway: i < 12 ? 'trunk' : 'primary',
      lanes: i < 12 ? 3 : 2,
      maxspeed: i < 12 ? 100 : 60,
      ref: 'NH-5',
      name: 'Himalayan Expressway',
      ...(i === 2 ? { destination: 'Dharampur;Kasauli Ridge' } : {}),
    });
  }

  // Ramp branching right from NE-5 around s=650m
  const rampCoords = [
    { east: 8.5, north: 650, s: 0, h: 12 },
    { east: 16.0, north: 700, s: 51, h: 20 },
    { east: 30.0, north: 760, s: 113, h: 24 },
    { east: 48.0, north: 820, s: 176, h: 22 },
  ];
  const rampPoints: RawOsmRoutePoint[] = rampCoords.map((rc) => {
    const { lat, lon } = metersToLatLon(rc.east, rc.north);
    return {
      lat,
      lon,
      s_m: rc.s,
      heading: rc.h,
      elev_m: 225,
      highway: 'motorway_link',
      lanes: 1,
      maxspeed: 55,
    };
  });

  const kasauliPos = metersToLatLon(curEast, curNorth - 150);

  const parsed = safeValidateRouteJson({
    version: 1,
    source: 'OpenStreetMap contributors (ODbL) - Test Fixture',
    elevation_source: 'Open-Meteo Copernicus DEM Test Fixture',
    total_m: 900,
    origin: { lat: ORIGIN_LAT, lon: ORIGIN_LON, elev_m: 225 },
    carriageways: [
      {
        id: 'ne5_expy',
        name: 'Delhi-Katra Expressway (NE-5)',
        direction: 'bidirectional',
        lane_width_m: 3.75,
        points: ne5Points,
      },
      {
        id: 'nh5_hills',
        name: 'Himalayan Expressway (NH-5)',
        direction: 'forward',
        lane_width_m: 3.5,
        points: nh5Points,
      },
    ],
    ramps: [
      {
        id: 'kmp_exit_ramp',
        name: 'KMP Exit Ramp',
        from_carriageway: 'ne5_expy',
        to_carriageway: 'nh5_hills',
        points: rampPoints,
      },
    ],
    tunnels: [
      {
        id: 'barog_portal',
        name: 'Barog Bore',
        carriageway_id: 'nh5_hills',
        start_s_m: 180,
        end_s_m: 300,
      },
    ],
    bridges: [
      {
        id: 'ghaggar_viaduct',
        name: 'Ghaggar Viaduct',
        carriageway_id: 'ne5_expy',
        start_s_m: 420,
        end_s_m: 520,
      },
    ],
    signs: [
      {
        id: 'ne5_blue_gantry',
        carriageway_id: 'ne5_expy',
        s_m: 300,
        ref: 'NE-5',
        destinations: ['Ambala', 'KMP Interchange'],
        gantry: true,
      },
      {
        id: 'nh5_green_gantry',
        carriageway_id: 'nh5_hills',
        s_m: 100,
        ref: 'NH-5',
        destinations: ['Dharampur', 'Kasauli Ridge'],
        gantry: true,
      },
      {
        // Intentionally inside Barog tunnel (180..300m) to verify portal exclusion & nudge
        id: 'nh5_inside_tunnel_sign',
        carriageway_id: 'nh5_hills',
        s_m: 240,
        ref: 'NH-5',
        destinations: ['Shimla'],
        gantry: true,
      },
    ],
    tolls: [
      {
        id: 'kmp_toll_plaza',
        name: 'KMP Main Toll',
        carriageway_id: 'ne5_expy',
        s_m: 820,
        lanes: 8,
      },
    ],
    landmarks: [
      {
        id: 'kasauli_lm',
        name: 'Kasauli Ridge',
        kind: 'viewpoint',
        lat: kasauliPos.lat,
        lon: kasauliPos.lon,
        s_m: 1050,
        elev_m: 280,
      },
    ],
  });
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.data;
}

test('formatSignDistanceText & isExpresswayClass follow IRC rules', () => {
  assert.equal(formatSignDistanceText(244), '240 m');
  assert.equal(formatSignDistanceText(1420), '1.4 km');
  assert.equal(formatSignDistanceText(12400), '12 km');

  assert.equal(isExpresswayClass('motorway', 'NH-44'), true);
  assert.equal(isExpresswayClass('trunk', 'NE-5'), true);
  assert.equal(isExpresswayClass('trunk', 'KMP Expressway'), true);
  assert.equal(isExpresswayClass('trunk', 'NH-5'), false);
  assert.equal(isExpresswayClass('primary', 'SH-17'), false);
});

test('buildOsmSignPlan produces blue/green gantries, cantilevers, speed limits, km stones, and chevrons from route.json', () => {
  const route = buildMultiCorridorSignFixture();
  const roadPlan = buildOsmRoadPlan(route);
  const { signs, stats } = buildOsmSignPlan(route, roadPlan.paths);

  assert.equal(stats.built, true);
  assert.ok(stats.blueBoardCount >= 1, `expected blueBoardCount >= 1, got ${stats.blueBoardCount}`);
  assert.ok(stats.greenBoardCount >= 1, `expected greenBoardCount >= 1, got ${stats.greenBoardCount}`);
  assert.ok(stats.gantryCount >= 2, `expected gantryCount >= 2, got ${stats.gantryCount}`);
  assert.ok(stats.cantileverCount >= 1, `expected toll warning cantilever, got ${stats.cantileverCount}`);
  assert.ok(stats.speedLimitCount >= 3, `expected speed transitions (120/100/60), got ${stats.speedLimitCount}`);
  assert.ok(stats.kmStoneCount >= 2, `expected km stones >= 2, got ${stats.kmStoneCount}`);
  assert.ok(stats.chevronCount >= 2, `expected outer curve chevrons >= 2, got ${stats.chevronCount}`);

  // Clearances & tunnel exclusion
  assert.ok(stats.minGantryClearanceM >= 5.5, `gantry clearance ${stats.minGantryClearanceM} < 5.5m`);
  assert.equal(stats.maxSignsInsideTunnels, 0);
  assert.equal(stats.postsOutsideGuardrail, true);

  // Verify LHT shoulder alignment (all shoulder posts on left outer shoulder: lateralU < leftGuardrailU)
  const speedSigns = signs.filter((s) => s.kind === 'speed_limit');
  const speedLimitsFound = new Set(speedSigns.map((s) => s.speedLimitKmh));
  assert.ok(speedLimitsFound.has(120), 'missing 120 km/h speed limit');
  assert.ok(speedLimitsFound.has(100), 'missing 100 km/h speed limit');
  assert.ok(speedLimitsFound.has(60), 'missing 60 km/h speed limit');
  for (const ss of speedSigns) {
    assert.ok(ss.lateralU < ss.leftGuardrailU, `LHT speed limit must sit outside left guardrail`);
  }

  // Verify blue expressway gantry reads real NE-5 destination + forward LHT lanes
  const ne5Gantry = signs.find((s) => s.id === 'ne5_blue_gantry');
  assert.ok(ne5Gantry, 'missing ne5_blue_gantry');
  assert.equal(ne5Gantry.palette, 'blue');
  assert.equal(ne5Gantry.shield, 'NE-5');
  assert.equal(ne5Gantry.hasCenterMedian, true);
  assert.ok(ne5Gantry.forwardMidU < 0, 'bidirectional LHT gantry board must center over left carriageway');
  assert.equal(ne5Gantry.destinations[0].place, 'AMBALA');

  // Verify green highway gantry computes real distance toward Kasauli Ridge landmark
  const nh5Gantry = signs.find((s) => s.id === 'nh5_green_gantry');
  assert.ok(nh5Gantry, 'missing nh5_green_gantry');
  assert.equal(nh5Gantry.palette, 'green');
  assert.equal(nh5Gantry.shield, 'NH-5');
  const kasauliRow = nh5Gantry.destinations.find((d) => d.place.includes('KASAULI'));
  assert.ok(kasauliRow, 'missing KASAULI RIDGE row');
  assert.match(kasauliRow.distanceText, /^\d+(\.\d+)?\s+(m|km)$/);

  // Verify toll warning cantilever uses toll data without adding payment gameplay
  const tollWarn = signs.find((s) => s.id === 'kmp_toll_plaza_warn_sign');
  assert.ok(tollWarn, 'missing toll advance warning cantilever');
  assert.equal(tollWarn.kind, 'cantilever_board');
  assert.equal(tollWarn.exitTab, 'TOLL');
  assert.ok(tollWarn.lateralU < tollWarn.leftGuardrailU, 'LHT cantilever post on left shoulder');

  // Verify sign placed inside Barog tunnel was nudged cleanly outside tunnel portal margin
  const nudgedTunnelSign = signs.find((s) => s.id === 'nh5_inside_tunnel_sign');
  if (nudgedTunnelSign) {
    assert.ok(
      nudgedTunnelSign.sM < 180 - 24 || nudgedTunnelSign.sM > 300 + 24,
      `sign sM=${nudgedTunnelSign.sM} failed tunnel portal exclusion`
    );
  }
});
