import test from 'node:test';
import assert from 'node:assert/strict';
import { lonLatToTileFrac, planOsmStaticMap } from './osmStaticMap';

test('lonLatToTileFrac maps the equator/prime meridian to the centre tile', () => {
  const atZero = lonLatToTileFrac(0, 0, 0);
  assert.ok(Math.abs(atZero.x - 0.5) < 1e-9);
  assert.ok(Math.abs(atZero.y - 0.5) < 1e-9);

  const delhiZ10 = lonLatToTileFrac(77.209, 28.6139, 10);
  assert.ok(delhiZ10.x > 0 && delhiZ10.x < 1024);
  assert.ok(delhiZ10.y > 0 && delhiZ10.y < 1024);
  const lehZ10 = lonLatToTileFrac(77.7786, 34.0168, 10);
  assert.ok(lehZ10.y < delhiZ10.y, 'higher latitude must map to a smaller tile y');
  assert.ok(lehZ10.x > delhiZ10.x, 'eastern longitude must map to a larger tile x');
});

test('planOsmStaticMap frames a multi-city route with a seamless tile grid', () => {
  const route = [
    { lat: 28.6139, lon: 77.209 },
    { lat: 30.7333, lon: 76.7666 },
    { lat: 31.135, lon: 77.1717 },
  ];
  const plan = planOsmStaticMap(route, 420, 200);
  assert.ok(plan.zoom >= 3 && plan.zoom <= 15);
  assert.ok(plan.tiles.length > 0);
  for (const tile of plan.tiles) {
    assert.ok(Number.isInteger(tile.x) && Number.isInteger(tile.y));
    assert.ok(tile.x >= 0 && tile.x < 2 ** tile.z);
    assert.ok(tile.y >= 0 && tile.y < 2 ** tile.z);
    assert.ok(tile.url.startsWith('https://tile.openstreetmap.org/'));
  }
  for (const p of plan.route) {
    assert.ok(p.x >= 0 && p.x <= plan.width);
    assert.ok(p.y >= 0 && p.y <= plan.height);
  }
  assert.ok(plan.attribution.includes('OpenStreetMap'));
});

test('planOsmStaticMap zooms in tighter for nearby cities than for cross-country routes', () => {
  const nearby = planOsmStaticMap([
    { lat: 28.6139, lon: 77.209 },
    { lat: 28.4595, lon: 77.0266 },
  ]);
  const far = planOsmStaticMap([
    { lat: 28.4595, lon: 77.0266 },
    { lat: 34.0168, lon: 77.7786 },
  ]);
  assert.ok(nearby.zoom > far.zoom, `nearby ${nearby.zoom} should exceed far ${far.zoom}`);
});
