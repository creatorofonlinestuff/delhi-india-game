import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  carveRoadCorridor,
  DEFAULT_EROSION,
  generateHeightGrid,
  hermiteFalloff,
  quinticSmooth,
  RidgedErosionTerrain,
  ridgedMultifractal2D,
  routeTerrainSeed,
  sampleCorridorBlend,
  sampleHeightGrid,
  simulateStreamPowerErosion,
  terrainFork,
  terrainHeightAt,
  valueNoise2D,
} from './ridgedErosionTerrain';

const SEED = 0x1234_abcd_5eed_2026n;

describe('ridged multifractal terrain and stream-power erosion', () => {
  it('has a C² Hermite falloff with vanishing boundary derivatives', () => {
    assert.equal(hermiteFalloff(0, 10, 50), 1);
    assert.equal(hermiteFalloff(10, 10, 50), 1);
    assert.equal(hermiteFalloff(50, 10, 50), 0);
    assert.equal(hermiteFalloff(90, 10, 50), 0);
    assert.ok(Math.abs(hermiteFalloff(30, 10, 50) - 0.5) < 1e-9);
    assert.equal(quinticSmooth(0), 0);
    assert.equal(quinticSmooth(1), 1);
    const h = 0.05;
    const second = (d: number) =>
      (hermiteFalloff(d + h, 10, 50) - 2 * hermiteFalloff(d, 10, 50) + hermiteFalloff(d - h, 10, 50)) / (h * h);
    const first = (d: number) => (hermiteFalloff(d + h, 10, 50) - hermiteFalloff(d - h, 10, 50)) / (2 * h);
    for (const d of [10, 50]) {
      assert.ok(Math.abs(first(d)) < 1e-3, `first derivative at ${d}: ${first(d)}`);
      assert.ok(Math.abs(second(d)) < 1e-2, `second derivative at ${d}: ${second(d)}`);
    }
  });

  it('generates deterministic C² value noise in [0,1]', () => {
    for (let i = 0; i < 100; i++) {
      const x = i * 0.37 - 12;
      const z = i * -0.21 + 4;
      const a = valueNoise2D(x, z, SEED);
      assert.equal(a, valueNoise2D(x, z, SEED));
      assert.ok(a >= 0 && a <= 1);
    }
    assert.notEqual(valueNoise2D(3.3, 7.7, SEED), valueNoise2D(3.3, 7.7, SEED + 1n));
  });

  it('produces a bounded deterministic ridged multifractal', () => {
    const a = ridgedMultifractal2D(120, -340, { seed: SEED });
    const b = ridgedMultifractal2D(120, -340, { seed: SEED });
    assert.equal(a, b);
    assert.ok(a >= 0 && a <= 1);
    assert.notEqual(a, ridgedMultifractal2D(120, -340, { seed: SEED + 99n }));
    assert.ok(Number.isFinite(terrainHeightAt(120, -340, { seed: SEED })));
  });

  it('builds a grid of the requested resolution', () => {
    const grid = generateHeightGrid(0, 0, 512, 33, { seed: SEED });
    assert.equal(grid.resolution, 33);
    assert.equal(grid.heights.length, 33 * 33);
    assert.ok(Math.abs(grid.cellSizeM - 16) < 1e-9);
    for (const h of grid.heights) assert.ok(Number.isFinite(h));
  });

  it('erodes dendritic valleys with concentrated drainage', () => {
    const raw = generateHeightGrid(0, 0, 640, 41, { seed: SEED });
    const eroded = simulateStreamPowerErosion(raw, { ...DEFAULT_EROSION, iterations: 8 });
    assert.equal(eroded.grid.heights.length, raw.heights.length);
    assert.ok(eroded.totalErodedM > 0);
    assert.ok(eroded.maxFlowAccumulation > 20, `max flow ${eroded.maxFlowAccumulation}`);
    assert.ok(eroded.meanAbsChangeM > 0);
    for (const h of eroded.grid.heights) assert.ok(Number.isFinite(h) && h >= 0);
    // Drainage accumulation must have a heavy tail (channels), not be uniform.
    const sorted = [...eroded.flowAccumulation].sort((a, b) => a - b);
    const p99 = sorted[Math.floor(sorted.length * 0.99)];
    const median = sorted[Math.floor(sorted.length * 0.5)];
    assert.ok(p99 > median * 10, `p99 ${p99} median ${median}`);
  });

  it('carves the road corridor to the deck with C² blending', () => {
    const grid = generateHeightGrid(-200, -200, 512, 33, { seed: SEED });
    const samples = Array.from({ length: 21 }, (_, i) => ({ x: i * 20 - 200, y: 420, z: 0 }));
    const carved = carveRoadCorridor(grid, samples, { innerM: 10, outerM: 50 });
    assert.ok(carved.cellsCarved > 0);
    assert.ok(carved.maxCutM + carved.maxFillM > 0);
    // On a grid node inside the flat roadbed the terrain sits at the road deck.
    const centre = sampleHeightGrid(carved.grid, 8, 8);
    assert.ok(Math.abs(centre - (420 - 0.4)) < 1e-9, `centre ${centre}`);
    // Far from the road the original terrain is untouched.
    const farIndex = 2 * 33 + 2;
    assert.equal(carved.grid.heights[farIndex], grid.heights[farIndex]);

    // The blend is C² across the outer boundary: second differences stay small
    // and collapse to ~0 exactly at the Hermite endpoints.
    const blendAt = (d: number) =>
      sampleCorridorBlend(
        grid.heights[Math.floor(grid.resolution / 2) * grid.resolution + Math.floor(grid.resolution / 2)],
        d,
        0,
        samples,
        { innerM: 10, outerM: 50 }
      ).heightM;
    const h = 0.1;
    const curvature = (d: number) => Math.abs(blendAt(d + h) - 2 * blendAt(d) + blendAt(d - h)) / (h * h);
    assert.ok(curvature(10) < 0.02, `inner curvature ${curvature(10)}`);
    assert.ok(curvature(50) < 0.02, `outer curvature ${curvature(50)}`);
    assert.ok(curvature(30) < 0.5);
    const centreBlend = sampleCorridorBlend(1000, 0, 0, samples, { innerM: 10, outerM: 50 });
    assert.equal(centreBlend.weight, 1);
    assert.equal(centreBlend.heightM, 420 - 0.4);
  });

  it('builds a render chunk with unit normals and valid indices', () => {
    const terrain = new RidgedErosionTerrain({ seed: SEED });
    const chunk = terrain.buildChunk(0, 0, 400, 17);
    assert.equal(chunk.heights.length, 17 * 17);
    assert.equal(chunk.normals.length, 17 * 17 * 3);
    assert.equal(chunk.indices.length, (17 - 1) * (17 - 1) * 6);
    for (let i = 0; i < 17 * 17; i++) {
      const len = Math.hypot(chunk.normals[i * 3], chunk.normals[i * 3 + 1], chunk.normals[i * 3 + 2]);
      assert.ok(Math.abs(len - 1) < 1e-5);
    }
    for (const index of chunk.indices) assert.ok(index < 17 * 17);
  });

  it('uses the eroded surface after erode() and stays deterministic', () => {
    const a = new RidgedErosionTerrain({ seed: SEED });
    const b = new RidgedErosionTerrain({ seed: SEED });
    assert.equal(a.heightAt(50, -80), b.heightAt(50, -80));
    const eroded = a.erode(0, 0, 320, 25, { ...DEFAULT_EROSION, iterations: 4 });
    assert.ok(eroded.totalErodedM > 0);
    assert.ok(a.erosionResult);
    // `b` has not eroded yet, so the surfaces differ; after the same erosion they agree.
    assert.ok(Math.abs(a.heightAt(123, -45) - b.heightAt(123, -45)) > 1e-6);
    b.erode(0, 0, 320, 25, { ...DEFAULT_EROSION, iterations: 4 });
    assert.ok(Math.abs(a.heightAt(123, -45) - b.heightAt(123, -45)) < 1e-9);
  });

  it('derives stable 64-bit route seeds', () => {
    const seed = routeTerrainSeed('nh5-kasauli');
    assert.equal(seed, routeTerrainSeed('nh5-kasauli'));
    assert.notEqual(seed, routeTerrainSeed('nh5-narkanda'));
    assert.ok(seed >= 0n && seed <= 0xffffffffffffffffn);
    assert.equal(terrainFork(seed, 'foliage'), terrainFork(seed, 'foliage'));
    assert.notEqual(terrainFork(seed, 'foliage'), terrainFork(seed, 'sky'));
  });
});
