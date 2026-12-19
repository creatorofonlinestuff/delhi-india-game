import test from 'node:test';
import assert from 'node:assert/strict';
import { horizontalDistanceM, isGeoPoint, resampleGeoRoute } from './geographicRoute';
import { applyGeographicRoute, computePanRouteSummary } from './panNorthIndiaRoute';
import { RouteNetwork } from './routeGraph';

test('geographic resampling preserves endpoints and interpolates elevation', () => {
  const a = { lat: 28, lon: 77, elevationM: 200 };
  const b = { lat: 28.01, lon: 77, elevationM: 300 };
  const points = resampleGeoRoute([a, b], 200);
  assert.deepEqual(points[0], a);
  assert.deepEqual(points.at(-1), b);
  assert.ok(points.length > 5);
  assert.ok(horizontalDistanceM(points[0], points[1]) <= 201);
  assert.equal(isGeoPoint({ lat: 100, lon: 77 }), false);
});

test('routed geometry drives network GPS and uses provider distance', () => {
  const base = computePanRouteSummary('gurugram', 'kasauli', 7);
  const points = Array.from({ length: 101 }, (_, i) => ({ lat: 28.4 + i * 0.02, lon: 77 + Math.sin(i / 10) * 0.01, elevationM: 220 + i * 10 }));
  const plan = applyGeographicRoute(base, { points, distanceM: 250000, durationS: 12000, source: 'osrm' });
  assert.equal(plan.roadKm, 250);
  assert.equal(plan.segments.length, 4);
  const network = new RouteNetwork(plan);
  const gps = network.getGpsAtPosition('pan_leg_1', 0);
  assert.equal(gps.lat, points[0].lat);
  assert.equal(gps.lon, points[0].lon);
  assert.equal(network.getGpsAtPosition('pan_leg_4', 1).elevationM, points[100].elevationM);
});
