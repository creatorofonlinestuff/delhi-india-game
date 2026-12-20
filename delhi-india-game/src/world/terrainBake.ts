import * as THREE from 'three';

export type GeologicalZoneId =
  | 'haryana_plains'
  | 'chandigarh_terrace'
  | 'shivalik_foothills'
  | 'kasauli_ridge'
  | 'alpine_nh5'
  | 'uttarakhand_spur';

export interface TerrainBakeSample {
  heightM: number;
  slopeRad: number;
  slopeDeg: number;
  aspectRad: number;
  curvature: number;
  flowAccum: number;
  rockWeight: number;
  screeWeight: number;
  vegetationWeight: number;
  normal: { x: number; y: number; z: number };
  zone: GeologicalZoneId;
}

export interface CorridorCutFillSample {
  cutDepthM: number;
  fillDropM: number;
  hasCutBank: boolean;
  hasRetainingWall: boolean;
  uphillSide: -1 | 1;
}

const GRID_CELL_M = 48;

function fract(v: number): number {
  return v - Math.floor(v);
}

function hash2D(ix: number, iz: number, seed = 1337): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453123;
  return fract(n);
}

function smoothNoise2D(x: number, z: number, seed = 1337): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function ridgedFbm2D(x: number, z: number, octaves = 4, seed = 1337): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = smoothNoise2D(x * freq, z * freq, seed + i * 97);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return norm > 0 ? sum / norm : 0;
}

function gaussianBasin(x: number, z: number, cx: number, cz: number, rx: number, rz: number): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return Math.exp(-(dx * dx + dz * dz));
}

export function classifyGeologicalZone(x: number, z: number): GeologicalZoneId {
  const north = Math.max(0, -z);
  if (x > 260 && north > 4300 && north < 16400) {
    return 'uttarakhand_spur';
  }
  if (north <= 14200) return 'haryana_plains';
  if (north <= 16750) return 'chandigarh_terrace';
  if (north <= 18500) return 'shivalik_foothills';
  if (north <= 20900) return 'kasauli_ridge';
  return 'alpine_nh5';
}

/**
 * Computes raw geological elevation (pre-erosion) in world meters at continuous (x, z)
 * using domain-warped ridged multifractal strata weighted by Haryana/Chandigarh/Shivalik/Himalayan zones.
 */
function rawGeologicalHeight(x: number, z: number): number {
  const north = Math.max(0, -z);
  let base = 0;

  // Attenuate northern Shivalik/Himalayan uplift west of Chandigarh so Punjab NH-44 (Ludhiana-Jalandhar-Amritsar) stays true flat plains
  const eastHillFactor =
    x <= -1550 ? 0 : x < -1050 ? (x + 1550) / 500 : 1;

  if (north > 14200 && north <= 16750) {
    const u = (north - 14200) / 2550;
    base = u * u * 15 * (0.2 + 0.8 * eastHillFactor);
  } else if (north > 16750 && north <= 20900) {
    const hillU = (north - 16750) / 4150;
    base = 12 * (1 - eastHillFactor) + (15 + Math.pow(hillU, 1.35) * 242) * eastHillFactor;
  } else if (north > 20900) {
    const alpineU = Math.min(1.15, (north - 20900) / 2200);
    base = 12 * (1 - eastHillFactor) + (257 + Math.pow(alpineU, 1.12) * 265) * eastHillFactor;
  }

  if (north > 16600 && eastHillFactor > 0.01) {
    const kaushalyaDrop = gaussianBasin(x, z, 280, -17680, 320, 420) * 34;
    const kasauliRidgeBoost = gaussianBasin(x, z, -120, -20150, 560, 720) * 68;
    const dagshaiSpurBoost = gaussianBasin(x, z, 1180, -19350, 540, 620) * 58;
    const joharjiValley = gaussianBasin(x, z, 680, -20100, 290, 340) * 22;
    const peaceCrest = gaussianBasin(x, z, 460, -21080, 440, 420) * 44;
    const hatuPeakBoost = gaussianBasin(x, z, 1080, -22850, 650, 650) * 84;

    // Domain warp folding Shivalik sedimentary beds along NW-SE strike
    const warpX = (smoothNoise2D(x * 0.0014, z * 0.0014, 41) - 0.5) * 240;
    const warpZ = (smoothNoise2D(x * 0.0014 + 7.3, z * 0.0014 - 4.1, 89) - 0.5) * 240;
    const wx = x + warpX;
    const wz = z + warpZ;

    const ramp = Math.min(1, (north - 16600) / 2200);
    const ridgedMacro = ridgedFbm2D(wx * 0.0018, wz * 0.0018, 4, 307) * 52;
    const ridgedCrag = ridgedFbm2D(wx * 0.0062, wz * 0.0062, 3, 811) * 18;
    const strataTilt = Math.sin(wx * 0.0031 + wz * 0.0024) * 14;
    const gully = Math.sin(wx * 0.014 + Math.cos(wz * 0.009) * 1.4) * 4.5;

    base +=
      ((ridgedMacro + ridgedCrag + strataTilt + gully - 24) * ramp +
        kasauliRidgeBoost +
        dagshaiSpurBoost +
        peaceCrest +
        hatuPeakBoost -
        kaushalyaDrop -
        joharjiValley) *
      eastHillFactor;
  }

  if (x > 260 && north > 4300 && north < 16400) {
    const ukFactor =
      Math.min(1, (x - 260) / 760) * Math.min(1, (north - 4300) / 2200);
    const ukRidge = ridgedFbm2D(x * 0.0022, z * 0.0022, 3, 701) * 44;
    const mussoorieCrest = gaussianBasin(x, z, 1020, -12200, 620, 950) * 48;
    base = Math.max(base, ukFactor * (58 + ukRidge) + mussoorieCrest);
  }

  return base;
}

/**
 * Deterministic single-pass thermal + hydraulic erosion relaxation on a local 3x3 coarse stencil
 * so ridges remain sharp while steep talus aprons & dendritic drainage gullies emerge naturally.
 */
function coarseErodedGridHeight(ix: number, iz: number): number {
  const x = ix * GRID_CELL_M;
  const z = iz * GRID_CELL_M;
  const hC = rawGeologicalHeight(x, z);
  if (hC <= 0.05) return hC;

  const hN = rawGeologicalHeight(x, z - GRID_CELL_M);
  const hS = rawGeologicalHeight(x, z + GRID_CELL_M);
  const hE = rawGeologicalHeight(x + GRID_CELL_M, z);
  const hW = rawGeologicalHeight(x - GRID_CELL_M, z);

  const avgNeighbors = (hN + hS + hE + hW) * 0.25;
  const laplacian = avgNeighbors - hC;

  // Thermal scree smoothing on excessive cliff overhangs + hydraulic gully carving in concave valleys
  const maxLocalDiff = Math.max(
    Math.abs(hC - hN),
    Math.abs(hC - hS),
    Math.abs(hC - hE),
    Math.abs(hC - hW)
  );
  const talusThreshold = GRID_CELL_M * 0.58;
  const thermalTransfer =
    maxLocalDiff > talusThreshold ? laplacian * 0.28 : laplacian * 0.08;

  // Valley flow incision where neighbors drain inward (laplacian > 0)
  const hydraulicIncision = laplacian > 1.2 ? -Math.min(4.5, laplacian * 0.16) : 0;

  return Math.max(0, hC + thermalTransfer + hydraulicIncision);
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Deterministic bicubic Catmull-Rom upsampled terrain height from the eroded coarse grid,
 * returning 0 on flat Haryana plains south of Pinjore/Ghaggar unless on the eastern Uttarakhand spur.
 */
export function sampleBakedTerrainHeightM(x: number, z: number): number {
  const north = Math.max(0, -z);
  if (north <= 14200 && !(x > 260 && north > 4300)) {
    return 0;
  }

  const gx = x / GRID_CELL_M;
  const gz = z / GRID_CELL_M;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const tx = gx - ix;
  const tz = gz - iz;

  const rowVals = [0, 0, 0, 0];
  for (let r = -1; r <= 2; r++) {
    const c0 = coarseErodedGridHeight(ix - 1, iz + r);
    const c1 = coarseErodedGridHeight(ix, iz + r);
    const c2 = coarseErodedGridHeight(ix + 1, iz + r);
    const c3 = coarseErodedGridHeight(ix + 2, iz + r);
    rowVals[r + 1] = catmullRom(c0, c1, c2, c3, tx);
  }
  const macroHeight = catmullRom(rowVals[0], rowVals[1], rowVals[2], rowVals[3], tz);

  // Subtle meter-scale micro-relief only on hillside slopes
  const microRamp = Math.min(1, Math.max(0, (macroHeight - 6) / 24));
  const microDetail =
    (smoothNoise2D(x * 0.045, z * 0.045, 919) - 0.5) * 1.8 * microRamp;

  return Math.max(0, macroHeight + microDetail);
}

/**
 * Computes full terrain geomorphology sample (height, slope, aspect, curvature, flow accumulation,
 * and physically coherent rock/scree/vegetation surface weights).
 */
export function sampleBakedTerrain(x: number, z: number): TerrainBakeSample {
  const eps = 8;
  const hC = sampleBakedTerrainHeightM(x, z);
  const hL = sampleBakedTerrainHeightM(x - eps, z);
  const hR = sampleBakedTerrainHeightM(x + eps, z);
  const hD = sampleBakedTerrainHeightM(x, z + eps);
  const hU = sampleBakedTerrainHeightM(x, z - eps);

  const dhdx = (hR - hL) / (2 * eps);
  const dhdz = (hD - hU) / (2 * eps);
  const gradMag = Math.hypot(dhdx, dhdz);
  const slopeRad = Math.atan(gradMag);
  const slopeDeg = (slopeRad * 180) / Math.PI;
  const aspectRad = Math.atan2(dhdx, -dhdz);

  const laplacian = (hL + hR + hD + hU) * 0.25 - hC;
  const curvature = THREE.MathUtils.clamp(-laplacian / 6, -1, 1);
  // Concave hollows accumulate moisture/runoff -> higher flowAccum
  const flowAccum = THREE.MathUtils.clamp(0.22 + Math.max(0, laplacian / 5.5), 0, 1);

  const rockWeight = THREE.MathUtils.clamp((slopeDeg - 26) / 26, 0, 1);
  const screeWeight = THREE.MathUtils.clamp(
    (slopeDeg - 16) / 18 * (1 - rockWeight * 0.65) * (hC > 35 ? 1 : 0.2),
    0,
    1
  );
  const vegetationWeight = THREE.MathUtils.clamp(1 - rockWeight * 0.9 - screeWeight * 0.55, 0.08, 1);

  const invLen = 1 / Math.hypot(dhdx, 1, dhdz);
  const normal = {
    x: -dhdx * invLen || 0,
    y: invLen,
    z: -dhdz * invLen || 0,
  };

  return {
    heightM: hC,
    slopeRad,
    slopeDeg,
    aspectRad,
    curvature,
    flowAccum,
    rockWeight,
    screeWeight,
    vegetationWeight,
    normal,
    zone: classifyGeologicalZone(x, z),
  };
}

/**
 * Computes uphill cut-bank depth and downhill retaining-wall / fill drop at a road cross-section
 * so mountain corridors exhibit authentic cut/fill engineering without floating slabs or buried lanes.
 */
export function computeCorridorCutFill(
  centerX: number,
  centerZ: number,
  roadY: number,
  roadHalfWidth: number,
  rightVec: Pick<THREE.Vector3, 'x' | 'z'>
): CorridorCutFillSample {
  const probeOffset = roadHalfWidth + 6.5;
  const leftGround = sampleBakedTerrainHeightM(
    centerX - rightVec.x * probeOffset,
    centerZ - rightVec.z * probeOffset
  );
  const rightGround = sampleBakedTerrainHeightM(
    centerX + rightVec.x * probeOffset,
    centerZ + rightVec.z * probeOffset
  );

  const leftDelta = leftGround - roadY;
  const rightDelta = rightGround - roadY;

  const cutDepthM = Math.max(0, leftDelta, rightDelta);
  const fillDropM = Math.max(0, -leftDelta, -rightDelta);
  const uphillSide: -1 | 1 = leftDelta >= rightDelta ? -1 : 1;

  return {
    cutDepthM: Number(cutDepthM.toFixed(2)),
    fillDropM: Number(fillDropM.toFixed(2)),
    hasCutBank: cutDepthM >= 1.4,
    hasRetainingWall: fillDropM >= 1.6,
    uphillSide,
  };
}

/**
 * Multivariable heightfield y = f(x, z) combining multi-octave smooth noise,
 * analytical trigonometric ridges, and biome-weighted relief (flat alluvial plains,
 * eroded Aravalli sandstone cuestas, and towering Himalayan mountain folds).
 *
 * Himalayan and Shivalik relief is deliberately exaggerated relative to the
 * compressed route elevation: the road climbs ~0.14 world units per real metre,
 * so ridges must reach several hundred units above the corridor to read as real
 * jagged mountain walls instead of a flat carpet.
 */
export function samplePanTerrainHeightM(
  x: number,
  z: number,
  baseElevWorldY: number,
  aravalliWeight: number,
  himalayaWeight: number,
  foothillWeight: number
): number {
  const wx = x * 0.0016;
  const wz = z * 0.0016;

  // Domain-warped multi-octave ridge field: macro ranges + sharp crag detail.
  const warpX = (smoothNoise2D(wx * 1.1, wz * 1.1, 41) - 0.5) * 0.75;
  const warpZ = (smoothNoise2D(wx * 1.1 + 7.1, wz * 1.1 - 3.7, 97) - 0.5) * 0.75;

  const macroRidge = ridgedFbm2D(wx + warpX, wz + warpZ, 5, 307);
  const cragRidge = ridgedFbm2D(
    (wx + warpX) * 2.35 + 3.7,
    (wz + warpZ) * 2.35 - 1.9,
    4,
    613
  );
  const trigRidge =
    0.5 +
    0.5 *
      (Math.sin((wx + warpX) * 4.2 + Math.cos((wz + warpZ) * 2.9)) * 0.6 +
        Math.cos((wz - warpX) * 3.4) * 0.4);

  const ridgeProfile = THREE.MathUtils.clamp(
    macroRidge * 0.6 + cragRidge * 0.28 + trigRidge * 0.12,
    0,
    1
  );
  const peakSharp = Math.pow(ridgeProfile, 1.32);

  const himalayaRelief =
    himalayaWeight * (470 * peakSharp - 88 * (1 - ridgeProfile));
  const foothillRelief =
    foothillWeight * (185 * peakSharp - 34 * (1 - ridgeProfile));
  const aravalliRelief =
    aravalliWeight * (95 * Math.pow(trigRidge, 1.4) - 12 * (1 - trigRidge));
  const plainsRipple = (smoothNoise2D(x * 0.004, z * 0.004, 19) - 0.5) * 4.5;

  // Dendritic gully incision: sharp negative channels carved into steep slopes
  // give the massifs eroded imperfections instead of smooth plastic domes.
  const gully = Math.pow(
    Math.abs(smoothNoise2D((wx + warpX) * 7.3, (wz + warpZ) * 7.3, 211) - 0.5) * 2,
    3
  );
  const gullyCarve = gully * (himalayaWeight * 26 + foothillWeight * 12);

  const relief =
    himalayaRelief + foothillRelief + aravalliRelief + plainsRipple - gullyCarve;
  return Math.max(-4, baseElevWorldY - 2.2 + relief);
}

/**
 * Evaluates unit surface normal n = (-df/dx, 1, -df/dz) / ||...|| and slope for terrain splatting.
 */
export function samplePanTerrainNormal(
  sampleHeightFn: (x: number, z: number) => number,
  x: number,
  z: number,
  eps = 6
): { normal: { x: number; y: number; z: number }; slope: number } {
  const hL = sampleHeightFn(x - eps, z);
  const hR = sampleHeightFn(x + eps, z);
  const hD = sampleHeightFn(x, z + eps);
  const hU = sampleHeightFn(x, z - eps);
  const dhdx = (hR - hL) / (2 * eps);
  const dhdz = (hD - hU) / (2 * eps);
  const gradMag = Math.hypot(dhdx, dhdz);
  const invLen = 1 / Math.hypot(dhdx, 1, dhdz);
  return {
    normal: {
      x: -dhdx * invLen || 0,
      y: invLen,
      z: -dhdz * invLen || 0,
    },
    slope: gradMag,
  };
}

