/**
 * Procedural Himalayan / Western Ghats terrain from a 64-bit seed.
 *
 * Height field: domain-warped ridged multifractal fBm. Each octave multiplies
 * the previous ridge weight, so crests stay sharp while valleys remain smooth.
 *
 * Erosion: stream-power incision on a grid. Flow is routed by steepest descent,
 * drainage area accumulates in topological order, and each cell is incised by
 * K·A^m·S^n (with an incision cap that cannot invert a slope), followed by
 * thermal smoothing. This carves dendritic valleys without a heightmap asset.
 *
 * Road corridor: the terrain is blended toward the road deck with a quintic
 * Hermite window whose first and second derivatives vanish at both ends, so the
 * cut/fill surface meets the natural terrain with C² continuity (no cliff clip).
 */

import { hash64, splitmix64 } from '../lib/math/seedPacket';

export interface HeightGrid {
  originX: number;
  originZ: number;
  sizeM: number;
  resolution: number;
  cellSizeM: number;
  heights: Float64Array;
}

export interface TerrainFieldOptions {
  seed?: bigint;
  baseScaleM?: number;
  octaves?: number;
  lacunarity?: number;
  gain?: number;
  amplitudeM?: number;
  warpStrength?: number;
  ridgeSharpness?: number;
}

export const DEFAULT_TERRAIN_OPTIONS: Required<TerrainFieldOptions> = {
  seed: 0x5eed_2026n,
  baseScaleM: 620,
  octaves: 5,
  lacunarity: 2.03,
  gain: 0.5,
  amplitudeM: 780,
  warpStrength: 0.42,
  ridgeSharpness: 1,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function seedHalves(seed: bigint): { lo: number; hi: number } {
  return { lo: Number(seed & 0xffffffffn) >>> 0, hi: Number((seed >> 32n) & 0xffffffffn) >>> 0 };
}

function hash2i(ix: number, iz: number, lo: number, hi: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ lo ^ Math.imul(hi, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Quintic (C²) smoothstep. */
export function quinticSmooth(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

/** C² Hermite falloff: 1 inside, 0 outside, zero first/second derivative at both ends. */
export function hermiteFalloff(distanceM: number, innerM: number, outerM: number): number {
  if (outerM <= innerM) return distanceM <= innerM ? 1 : 0;
  return quinticSmooth((outerM - distanceM) / (outerM - innerM));
}

/** C² value noise in 2D (quintic interpolation of hashed lattice values). */
export function valueNoise2D(x: number, z: number, seed: bigint): number {
  const { lo, hi } = seedHalves(seed);
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = quinticSmooth(x - ix);
  const fz = quinticSmooth(z - iz);
  const a = hash2i(ix, iz, lo, hi);
  const b = hash2i(ix + 1, iz, lo, hi);
  const c = hash2i(ix, iz + 1, lo, hi);
  const d = hash2i(ix + 1, iz + 1, lo, hi);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/** Domain-warped ridged multifractal in [0, 1]. */
export function ridgedMultifractal2D(x: number, z: number, options: TerrainFieldOptions = {}): number {
  const opts = { ...DEFAULT_TERRAIN_OPTIONS, ...options };
  const scale = Math.max(1, opts.baseScaleM);
  const warp = opts.warpStrength * scale * 0.35;
  const wx = x + (valueNoise2D(x / scale + 11.3, z / scale - 4.7, opts.seed ^ 0x9e3779b97f4a7c15n) - 0.5) * warp;
  const wz = z + (valueNoise2D(x / scale - 7.1, z / scale + 3.9, opts.seed ^ 0xc2b2ae3d27d4eb4fn) - 0.5) * warp;
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;
  let weight = 1;
  for (let octave = 0; octave < Math.max(1, Math.floor(opts.octaves)); octave++) {
    const n = valueNoise2D(
      (wx / scale) * frequency,
      (wz / scale) * frequency,
      opts.seed + BigInt(octave) * 0x9e3779b1n
    );
    let ridge = 1 - Math.abs(n * 2 - 1);
    ridge = Math.pow(ridge, 1 + opts.ridgeSharpness);
    ridge *= weight;
    weight = clamp(ridge * 2.1, 0.18, 1);
    sum += ridge * amplitude;
    norm += amplitude;
    frequency *= opts.lacunarity;
    amplitude *= opts.gain;
  }
  return norm > 0 ? clamp(sum / norm, 0, 1) : 0;
}

/** Analytic terrain height (metres) at a world point. */
export function terrainHeightAt(x: number, z: number, options: TerrainFieldOptions = {}): number {
  const opts = { ...DEFAULT_TERRAIN_OPTIONS, ...options };
  const macro = ridgedMultifractal2D(x, z, { ...opts, baseScaleM: opts.baseScaleM * 2.6, octaves: Math.max(2, opts.octaves - 2) });
  const detail = ridgedMultifractal2D(x, z, opts);
  return (macro * 0.72 + detail * 0.28) * opts.amplitudeM;
}

// ---------------------------------------------------------------------------
// Stream-power erosion
// ---------------------------------------------------------------------------

export interface ErosionParams {
  iterations: number;
  /** Drainage-area exponent m (0.5 is the detachment-limited concavity). */
  drainageExponent: number;
  /** Slope exponent n (1 = detachment-limited). */
  slopeExponent: number;
  erodibility: number;
  upliftMPerIteration: number;
  /** Incision cannot exceed this fraction of the local drop. */
  maxIncisionFraction: number;
  depositFraction: number;
  thermalSmoothing: number;
}

export const DEFAULT_EROSION: ErosionParams = {
  iterations: 12,
  drainageExponent: 0.5,
  slopeExponent: 1,
  erodibility: 2.4,
  upliftMPerIteration: 0.35,
  maxIncisionFraction: 0.45,
  depositFraction: 0.25,
  thermalSmoothing: 0.08,
};

export interface ErosionResult {
  grid: HeightGrid;
  flowAccumulation: Float64Array;
  totalErodedM: number;
  maxFlowAccumulation: number;
  iterations: number;
  meanAbsChangeM: number;
}

/** Generates a raw ridged terrain grid. */
export function generateHeightGrid(
  originX: number,
  originZ: number,
  sizeM: number,
  resolution: number,
  options: TerrainFieldOptions = {}
): HeightGrid {
  const res = Math.max(2, Math.floor(resolution));
  const cellSizeM = sizeM / (res - 1);
  const heights = new Float64Array(res * res);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      heights[j * res + i] = terrainHeightAt(originX + i * cellSizeM, originZ + j * cellSizeM, options);
    }
  }
  return { originX, originZ, sizeM, resolution: res, cellSizeM, heights };
}

/** Steepest-descent receiver for one cell, or -1 at a boundary outlet. */
function steepestReceiver(
  heights: Float64Array,
  res: number,
  index: number,
  neighbourDist: number[]
): number {
  const i = index % res;
  const j = Math.floor(index / res);
  let best = -1;
  let bestSlope = 0;
  for (let k = 0; k < 9; k++) {
    const ni = i + (k % 3) - 1;
    const nj = j + Math.floor(k / 3) - 1;
    if ((ni === i && nj === j) || ni < 0 || nj < 0 || ni >= res || nj >= res) continue;
    const nIndex = nj * res + ni;
    const drop = heights[index] - heights[nIndex];
    const slope = drop / neighbourDist[k];
    if (slope > bestSlope) {
      bestSlope = slope;
      best = nIndex;
    }
  }
  return best;
}

/** D8 offsets and their metric distances. */
const D8 = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * Explicit stream-power incision: route flow, accumulate drainage area, incise
 * by K·A^m·S^n, deposit a fraction downstream, uplift, thermally smooth.
 */
export function simulateStreamPowerErosion(
  input: HeightGrid,
  params: ErosionParams = DEFAULT_EROSION
): ErosionResult {
  const res = input.resolution;
  const n = res * res;
  const cell = input.cellSizeM;
  const neighbourDist = D8.map((k) => {
    const di = (k % 3) - 1;
    const dj = Math.floor(k / 3) - 1;
    return Math.hypot(di, dj) * cell;
  });
  const heights = Float64Array.from(input.heights);
  let totalEroded = 0;
  let maxFlow = 0;
  let flow = new Float64Array(n);

  for (let iteration = 0; iteration < Math.max(0, Math.floor(params.iterations)); iteration++) {
    const receivers = new Int32Array(n);
    for (let index = 0; index < n; index++) receivers[index] = steepestReceiver(heights, res, index, neighbourDist);
    // Process cells from high to low so every receiver is visited after all of
    // its donors: height order is a topological order for steepest descent.
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => heights[b] - heights[a]);
    flow = new Float64Array(n).fill(1);
    for (const index of order) {
      const receiver = receivers[index];
      if (receiver >= 0) flow[receiver] += flow[index];
    }
    let maxFlowThisIteration = 1;
    for (let index = 0; index < n; index++) maxFlowThisIteration = Math.max(maxFlowThisIteration, flow[index]);
    maxFlow = Math.max(maxFlow, maxFlowThisIteration);

    const changes = new Float64Array(n);
    for (let index = 0; index < n; index++) {
      const receiver = receivers[index];
      if (receiver < 0) continue;
      const drop = Math.max(0, heights[index] - heights[receiver]);
      if (drop < 1e-6) continue;
      const slope = drop / cell;
      const incision =
        params.erodibility *
        Math.pow(flow[index], params.drainageExponent) *
        Math.pow(slope, params.slopeExponent);
      const capped = Math.min(incision, drop * params.maxIncisionFraction);
      changes[index] -= capped;
      changes[receiver] += capped * params.depositFraction;
      totalEroded += capped * (1 - params.depositFraction);
    }

    for (let index = 0; index < n; index++) {
      heights[index] = Math.max(0, heights[index] + changes[index] + params.upliftMPerIteration);
    }

    // Thermal smoothing (one explicit Laplacian pass, boundary-clamped).
    if (params.thermalSmoothing > 0) {
      const smoothed = Float64Array.from(heights);
      for (let j = 1; j < res - 1; j++) {
        for (let i = 1; i < res - 1; i++) {
          const index = j * res + i;
          const laplacian =
            heights[index - 1] + heights[index + 1] + heights[index - res] + heights[index + res] - 4 * heights[index];
          smoothed[index] = heights[index] + laplacian * params.thermalSmoothing * 0.25;
        }
      }
      heights.set(smoothed);
    }
  }

  let absChange = 0;
  for (let i = 0; i < n; i++) absChange += Math.abs(heights[i] - input.heights[i]);
  return {
    grid: { ...input, heights },
    flowAccumulation: flow,
    totalErodedM: totalEroded,
    maxFlowAccumulation: maxFlow,
    iterations: Math.max(0, Math.floor(params.iterations)),
    meanAbsChangeM: absChange / n,
  };
}

/** Catmull-Rom bicubic sample of a height grid (C¹, clamped at the border). */
export function sampleHeightGrid(grid: HeightGrid, x: number, z: number): number {
  const res = grid.resolution;
  const u = clamp((x - grid.originX) / grid.cellSizeM, 0, res - 1);
  const v = clamp((z - grid.originZ) / grid.cellSizeM, 0, res - 1);
  const i = Math.floor(u);
  const j = Math.floor(v);
  const tx = u - i;
  const tz = v - j;
  const at = (ii: number, jj: number) =>
    grid.heights[clamp(jj, 0, res - 1) * res + clamp(ii, 0, res - 1)];
  const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) => {
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      0.5 *
      (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
    );
  };
  const rows = [0, 1, 2, 3].map((dj) =>
    catmull(at(i - 1, j + dj - 1), at(i, j + dj - 1), at(i + 1, j + dj - 1), at(i + 2, j + dj - 1), tx)
  );
  return catmull(rows[0], rows[1], rows[2], rows[3], tz);
}

export interface CorridorSplineSample {
  x: number;
  y: number;
  z: number;
}

export interface CorridorCarveOptions {
  /** Flat roadbed half-width, metres. */
  innerM?: number;
  /** Outer blend distance, metres. */
  outerM?: number;
  /** Roadbed sits this far below the spline elevation. */
  deckOffsetM?: number;
}

export interface CorridorCarveResult {
  grid: HeightGrid;
  cellsCarved: number;
  maxCutM: number;
  maxFillM: number;
}

interface NearestRoad {
  distanceM: number;
  elevationM: number;
}

function nearestRoadPoint(x: number, z: number, samples: readonly CorridorSplineSample[]): NearestRoad {
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestElevation = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lengthSq = abx * abx + abz * abz;
    const t = lengthSq > 1e-12 ? clamp(((x - a.x) * abx + (z - a.z) * abz) / lengthSq, 0, 1) : 0;
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestDistance) {
      bestDistance = d;
      bestElevation = a.y + (b.y - a.y) * t;
    }
  }
  return { distanceM: bestDistance, elevationM: bestElevation };
}

/**
 * Carves the road corridor into a grid with a C² Hermite falloff. Returns the
 * modified grid plus cut/fill statistics.
 */
export function carveRoadCorridor(
  grid: HeightGrid,
  samples: readonly CorridorSplineSample[],
  options: CorridorCarveOptions = {}
): CorridorCarveResult {
  if (samples.length === 0) return { grid, cellsCarved: 0, maxCutM: 0, maxFillM: 0 };
  const inner = Math.max(1, options.innerM ?? 9);
  const outer = Math.max(inner + 1, options.outerM ?? 46);
  const deck = options.deckOffsetM ?? 0.4;
  const heights = Float64Array.from(grid.heights);
  let cellsCarved = 0;
  let maxCut = 0;
  let maxFill = 0;
  for (let j = 0; j < grid.resolution; j++) {
    for (let i = 0; i < grid.resolution; i++) {
      const x = grid.originX + i * grid.cellSizeM;
      const z = grid.originZ + j * grid.cellSizeM;
      const nearest = nearestRoadPoint(x, z, samples);
      if (nearest.distanceM > outer) continue;
      const weight = hermiteFalloff(nearest.distanceM, inner, outer);
      if (weight <= 0) continue;
      const index = j * grid.resolution + i;
      const target = nearest.elevationM - deck;
      const delta = (target - heights[index]) * weight;
      heights[index] += delta;
      if (delta < 0) maxCut = Math.max(maxCut, -delta);
      else maxFill = Math.max(maxFill, delta);
      cellsCarved += 1;
    }
  }
  return { grid: { ...grid, heights }, cellsCarved, maxCutM: maxCut, maxFillM: maxFill };
}

/** Analytic corridor blend at an arbitrary point (no grid needed). */
export function sampleCorridorBlend(
  rawHeightM: number,
  x: number,
  z: number,
  samples: readonly CorridorSplineSample[],
  options: CorridorCarveOptions = {}
): { heightM: number; weight: number; distanceM: number; roadElevationM: number } {
  if (samples.length === 0) return { heightM: rawHeightM, weight: 0, distanceM: Infinity, roadElevationM: 0 };
  const inner = Math.max(1, options.innerM ?? 9);
  const outer = Math.max(inner + 1, options.outerM ?? 46);
  const nearest = nearestRoadPoint(x, z, samples);
  const weight = hermiteFalloff(nearest.distanceM, inner, outer);
  const target = nearest.elevationM - (options.deckOffsetM ?? 0.4);
  return {
    heightM: rawHeightM + (target - rawHeightM) * weight,
    weight,
    distanceM: nearest.distanceM,
    roadElevationM: nearest.elevationM,
  };
}

export interface TerrainChunk {
  originX: number;
  originZ: number;
  sizeM: number;
  resolution: number;
  heights: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/**
 * Runtime terrain field: raw analytic fBm, optionally eroded on a grid, and
 * optionally carved by a road corridor. `heightAt` is deterministic.
 */
export class RidgedErosionTerrain {
  readonly seed: bigint;
  readonly options: Required<TerrainFieldOptions>;
  private readonly corridorSamples: CorridorSplineSample[];
  private readonly corridorOptions: CorridorCarveOptions;
  private eroded: ErosionResult | null = null;

  constructor(
    options: TerrainFieldOptions & {
      corridor?: { samples: CorridorSplineSample[]; options?: CorridorCarveOptions };
    } = {}
  ) {
    const { corridor, ...terrain } = options;
    this.options = { ...DEFAULT_TERRAIN_OPTIONS, ...terrain };
    this.seed = this.options.seed;
    this.corridorSamples = corridor?.samples ?? [];
    this.corridorOptions = corridor?.options ?? {};
  }

  rawHeightAt(x: number, z: number): number {
    return terrainHeightAt(x, z, this.options);
  }

  heightAt(x: number, z: number): number {
    const raw = this.eroded
      ? sampleHeightGrid(this.eroded.grid, x, z)
      : this.rawHeightAt(x, z);
    return sampleCorridorBlend(raw, x, z, this.corridorSamples, this.corridorOptions).heightM;
  }

  /** Runs erosion once on a grid; subsequent samples read the eroded surface. */
  erode(
    originX: number,
    originZ: number,
    sizeM: number,
    resolution: number,
    params: ErosionParams = DEFAULT_EROSION
  ): ErosionResult {
    const raw = generateHeightGrid(originX, originZ, sizeM, resolution, this.options);
    this.eroded = simulateStreamPowerErosion(raw, params);
    return this.eroded;
  }

  get erosionResult(): ErosionResult | null {
    return this.eroded;
  }

  /** Builds a render chunk with analytic normals and triangle indices. */
  buildChunk(originX: number, originZ: number, sizeM: number, resolution: number): TerrainChunk {
    const res = Math.max(2, Math.floor(resolution));
    const cellSize = sizeM / (res - 1);
    const heights = new Float32Array(res * res);
    const normals = new Float32Array(res * res * 3);
    for (let j = 0; j < res; j++) {
      for (let i = 0; i < res; i++) {
        const x = originX + i * cellSize;
        const z = originZ + j * cellSize;
        const h = this.heightAt(x, z);
        heights[j * res + i] = h;
        const eps = Math.max(0.5, cellSize * 0.5);
        const dx = (this.heightAt(x + eps, z) - this.heightAt(x - eps, z)) / (2 * eps);
        const dz = (this.heightAt(x, z + eps) - this.heightAt(x, z - eps)) / (2 * eps);
        const nIndex = (j * res + i) * 3;
        const len = Math.hypot(-dx, 1, -dz);
        normals[nIndex] = -dx / len;
        normals[nIndex + 1] = 1 / len;
        normals[nIndex + 2] = -dz / len;
      }
    }
    const indices: number[] = [];
    for (let j = 0; j < res - 1; j++) {
      for (let i = 0; i < res - 1; i++) {
        const a = j * res + i;
        const b = a + 1;
        const c = a + res;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    return {
      originX,
      originZ,
      sizeM,
      resolution: res,
      heights,
      normals,
      indices: Uint32Array.from(indices),
    };
  }
}

/** Deterministic 64-bit seed for a named route, using the shared seed hash. */
export function routeTerrainSeed(routeId: string): bigint {
  return hash64(routeId);
}

/** A short deterministic seed stream for biome scattering. */
export function terrainFork(seed: bigint, label: string): bigint {
  return splitmix64(seed ^ hash64(label)).next();
}
