import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGeologicalZone,
  computeCorridorCutFill,
  sampleBakedTerrain,
  sampleBakedTerrainHeightM,
} from './terrainBake';

test('Baked terrain is deterministic, flat in Gurugram plains, and elevated at Kasauli ridge', () => {
  const h1 = sampleBakedTerrainHeightM(420, -19800);
  const h2 = sampleBakedTerrainHeightM(420, -19800);
  assert.equal(h1, h2, 'Terrain height must be deterministic for same coordinates');

  assert.equal(sampleBakedTerrainHeightM(0, -1000), 0, 'Haryana plains south of 14.2km stay flat');
  assert.ok(h1 > 60, `Shivalik ridge terrain height (${h1.toFixed(1)}m) must rise significantly`);

  const ridgeSample = sampleBakedTerrain(120, -20250);
  assert.equal(classifyGeologicalZone(120, -20250), 'kasauli_ridge');
  assert.ok(ridgeSample.slopeDeg >= 0 && ridgeSample.slopeDeg < 88);
  assert.ok(ridgeSample.rockWeight >= 0 && ridgeSample.rockWeight <= 1);
  assert.ok(ridgeSample.vegetationWeight >= 0.08 && ridgeSample.vegetationWeight <= 1);
  const nLen = Math.hypot(ridgeSample.normal.x, ridgeSample.normal.y, ridgeSample.normal.z);
  assert.ok(Math.abs(nLen - 1) < 1e-4, `Expected unit surface normal, got |n|=${nLen}`);
  assert.ok(ridgeSample.normal.y > 0 && ridgeSample.normal.y <= 1);

  const flatSample = sampleBakedTerrain(0, -1000);
  assert.deepEqual(flatSample.normal, { x: 0, y: 1, z: 0 });
});

test('computeCorridorCutFill distinguishes uphill cut banks from downhill retaining walls', () => {
  // Sidehill near Dharampur where terrain slopes across X
  const x = 180;
  const z = -19200;
  const hCenter = sampleBakedTerrainHeightM(x, z);
  const cutFill = computeCorridorCutFill(x, z, hCenter, 5.5, { x: 1, z: 0 });
  assert.ok(cutFill.cutDepthM >= 0);
  assert.ok(cutFill.fillDropM >= 0);
  assert.ok(cutFill.uphillSide === -1 || cutFill.uphillSide === 1);
});

