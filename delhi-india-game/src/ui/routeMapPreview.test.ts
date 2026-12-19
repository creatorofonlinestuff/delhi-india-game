import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIntegratedRouteMap, projectElevationToProfile } from './routeMapPreview';
import {
  getPanCityLinks,
  PAN_NORTH_INDIA_CITIES,
} from '../world/panNorthIndiaRoute';

test('integrated planner map draws the whole North India network with the selected route highlighted', () => {
  const model = buildIntegratedRouteMap({ startId: 'gurugram', endId: 'kasauli' });
  for (const city of PAN_NORTH_INDIA_CITIES) {
    assert.ok(model.svg.includes(`data-city-id="${city.id}"`), `missing city ${city.id}`);
  }
  const edges = getPanCityLinks();
  assert.ok(edges.length >= 20, `expected a dense corridor graph, got ${edges.length} edges`);
  const known = new Set(PAN_NORTH_INDIA_CITIES.map((c) => c.id));
  for (const [a, b] of edges) {
    assert.ok(known.has(a), `unknown link endpoint ${a}`);
    assert.ok(known.has(b), `unknown link endpoint ${b}`);
  }
  assert.ok(model.svg.includes('#38bdf8'), 'selected route highlight missing');
  assert.ok(model.svg.includes('pan-profile-marker'), 'elevation marker missing');
  assert.ok(model.profile.highM > model.profile.lowM);
});

test('route map elevation projection stays inside the profile box and clamps input', () => {
  const model = buildIntegratedRouteMap({ startId: 'delhi', endId: 'leh' });
  const p0 = projectElevationToProfile(model.profile, 0, model.profile.lowM);
  const p1 = projectElevationToProfile(model.profile, 1, model.profile.highM);
  assert.ok(Math.abs(p0.x - model.profile.x0) < 1e-6);
  assert.ok(Math.abs(p1.x - model.profile.x1) < 1e-6);
  assert.ok(Math.abs(p0.y - model.profile.y1) < 1e-6);
  assert.ok(Math.abs(p1.y - model.profile.y0) < 1e-6);

  const outside = projectElevationToProfile(model.profile, 2, 99999);
  assert.ok(outside.x <= model.profile.x1 + 1e-6);
  assert.ok(outside.y >= model.profile.y0 - 1e-6);
});

test('routed geometry overrides straight city hops while keeping all cities on the map', () => {
  const roadPoints = [
    { lat: 28.61, lon: 77.21, elevationM: 216 },
    { lat: 29.0, lon: 77.0, elevationM: 240 },
    { lat: 30.9, lon: 76.96, elevationM: 1795 },
  ];
  const model = buildIntegratedRouteMap({
    startId: 'delhi',
    endId: 'kasauli',
    roadPoints,
  });
  assert.ok(model.svg.includes('<polyline'));
  assert.equal(model.cityIds.length, PAN_NORTH_INDIA_CITIES.length);
  assert.ok(model.profile.highM >= 1700);
});
