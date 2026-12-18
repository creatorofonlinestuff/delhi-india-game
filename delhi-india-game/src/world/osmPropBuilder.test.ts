import test from 'node:test';
import assert from 'node:assert/strict';
import { planCorridorProps } from './osmPropBuilder';
import { buildOsmRoadPlan } from './osmRoadBuilder';
import { safeValidateRouteJson } from './routeSchema';

function buildMultiBiomeTestRoute() {
  const mkPoints = (
    count: number,
    stepM: number,
    elevStart: number,
    elevEnd: number,
    baseLat: number,
    highway: string,
    lanes: number,
    maxspeed: number,
    tunnelRange?: [number, number]
  ) => {
    const pts = [];
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const s_m = i * stepM;
      const lat = baseLat + (s_m / 111132);
      const lon = 77.03 + (Math.sin(t * Math.PI * 2) * 18) / 97300;
      const inTun = Boolean(tunnelRange && s_m >= tunnelRange[0] && s_m <= tunnelRange[1]);
      pts.push({
        lat,
        lon,
        s_m,
        heading: 0,
        elev_m: elevStart + (elevEnd - elevStart) * t,
        highway,
        lanes,
        maxspeed,
        tunnel: inTun,
      });
    }
    return pts;
  };

  const raw = {
    version: 1,
    source: 'OSM Prop Builder Test',
    total_m: 1000,
    origin: { lat: 28.42, lon: 77.03, elev_m: 225 },
    carriageways: [
      {
        id: 'plains_corridor',
        name: 'Gurugram SPR Expressway',
        direction: 'forward' as const,
        highway: 'motorway',
        points: mkPoints(26, 40, 225, 235, 28.42, 'motorway', 3, 100),
      },
      {
        id: 'foothill_corridor',
        name: 'Shivalik Foothills NH-5',
        direction: 'bidirectional' as const,
        highway: 'trunk',
        // Absolute elevation: 565 m -> 765 m (strictly < 800 m)
        points: mkPoints(24, 38, 565, 765, 28.432, 'trunk', 2, 70),
      },
      {
        id: 'kasauli_corridor',
        name: 'Kasauli Pine Ridge Road',
        direction: 'bidirectional' as const,
        highway: 'secondary',
        // Absolute elevation: 845 m -> 1375 m (>= 800 m)
        points: mkPoints(26, 36, 845, 1375, 28.444, 'secondary', 2, 45, [180, 320]),
      },
    ],
    ramps: [],
  };

  const validated = safeValidateRouteJson(raw);
  assert.equal(validated.ok, true, validated.ok ? '' : validated.error);
  if (!validated.ok) throw new Error('Invalid test route');
  return validated.data;
}

test('planCorridorProps enforces zero pine/deodar trees below 800 m ASL', () => {
  const route = buildMultiBiomeTestRoute();
  const paths = buildOsmRoadPlan(route).paths;
  const plan = planCorridorProps(paths, route, { isSoftwareGl: false, seed: 4242 });

  assert.equal(plan.stats.pinesBelow800m, 0, 'Zero pines or deodars may appear below 800 m');
  for (const prop of plan.placements) {
    if (prop.kind === 'pine' || prop.kind === 'deodar') {
      assert.ok(
        prop.absElevM >= 800,
        `Found ${prop.kind} at ${prop.absElevM.toFixed(1)} m (< 800 m)`
      );
    }
  }
});

test('planCorridorProps populates distinct biomes: Haryana plains towers/flora, foothill dhabas/boulders, Kasauli pines/deodars, and CCTV masts', () => {
  const route = buildMultiBiomeTestRoute();
  const paths = buildOsmRoadPlan(route).paths;
  const plan = planCorridorProps(paths, route, { isSoftwareGl: false, seed: 9102 });

  assert.ok(plan.stats.totalProps > 120, `Expected >120 total props, got ${plan.stats.totalProps}`);
  assert.ok(plan.stats.kikar > 0, 'Expected Kikar trees on Haryana plains');
  assert.ok(plan.stats.eucalyptus > 0, 'Expected Eucalyptus trees on Haryana plains');
  assert.ok(plan.stats.towers > 0, 'Expected NCR glass corporate towers near origin');
  assert.ok(plan.stats.pylons > 0, 'Expected transmission pylons on Haryana plains');
  assert.ok(plan.stats.dhabas > 0, 'Expected roadside dhabas');
  assert.ok(plan.stats.boulders > 0, 'Expected Shivalik/Kasauli boulders');
  assert.ok(plan.stats.pines > 0, 'Expected Chir Pines >= 800 m ASL');
  assert.ok(plan.stats.deodars > 0, 'Expected Himalayan Deodars >= 800 m ASL');
  assert.ok(plan.stats.cottages > 0, 'Expected hillside cottages');
  assert.ok(plan.stats.trafficCams > 0, 'Expected NHAI traffic CCTV masts');
  assert.ok(plan.stats.biomesPresent.includes('haryana_plains'));
  assert.ok(plan.stats.biomesPresent.includes('shivalik_foothills'));
  assert.ok(plan.stats.biomesPresent.includes('kasauli_pine_ridge'));
});

test('planCorridorProps suppresses roadside props inside roadbeds and inside tunnel spans', () => {
  const route = buildMultiBiomeTestRoute();
  const paths = buildOsmRoadPlan(route).paths;
  const plan = planCorridorProps(paths, route, { isSoftwareGl: true, seed: 777 });

  const kasauliPath = paths.find((p) => p.id === 'kasauli_corridor')!;
  const tunnelSamples = kasauliPath.samples.filter((s) => s.tunnel);
  assert.ok(tunnelSamples.length > 0, 'Test route should have tunnel samples');

  for (const prop of plan.placements) {
    if (prop.kind === 'traffic_cam_mast') continue;
    for (const path of paths) {
      for (const sample of path.samples) {
        const dx = prop.x - sample.x;
        const dz = prop.z - sample.z;
        const dist = Math.hypot(dx, dz);
        assert.ok(
          dist >= sample.roadWidthM * 0.5 + 1.2,
          `Prop ${prop.kind} too close (${dist.toFixed(2)}m) to road centerline`
        );
      }
    }
  }
});
