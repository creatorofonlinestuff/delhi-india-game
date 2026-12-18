import * as THREE from 'three';
import { OSM_ROAD_BUILDER_CONFIG } from '../config';
import { makeDryStoneMasonryTexture } from './materials';
import { OsmSampledPath, resolveRoadCrossSection } from './osmRoadBuilder';
import { NormalizedRouteData } from './routeSchema';
import {
  AtmosphericSkyUniforms,
  attachHeightFogShader,
  attachTerrainDetailAndFogShader,
  createRealisticWaterMaterial,
  HeightFogUniforms,
} from './skyDomeShader';

export type CorridorTerrainBiome =
  | 'haryana_plains'
  | 'chandigarh_terrace'
  | 'shivalik_foothills'
  | 'kasauli_pine_ridge';

export interface OsmTerrainCrossSectionPoint {
  lateralU: number;
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  slopeFactor: number;
}

export interface OsmTerrainCrossSectionResult {
  biome: CorridorTerrainBiome;
  absElevM: number;
  hillSide: -1 | 1;
  slopeWave: number;
  cutDepthM: number;
  fillDropM: number;
  hasCutBank: boolean;
  hasVDrain: boolean;
  hasRetainingWall: boolean;
  isBridgeGorge: boolean;
  isTunnelRidge: boolean;
  tunnelRoofY: number | null;
  points: OsmTerrainCrossSectionPoint[];
}

export interface OsmWaterChannel {
  id: string;
  kind: 'bridge_river' | 'gorge_stream';
  points: Array<{ x: number; y: number; z: number; halfWidthM: number }>;
}

export interface OsmTerrainStats {
  built: boolean;
  drawCalls: number;
  triangles: number;
  corridorLengthM: number;
  cutBankMeters: number;
  retainingWallMeters: number;
  vDrainMeters: number;
  waterSurfaceCount: number;
  bridgeGorgeCount: number;
  tunnelRidgeCount: number;
  minElevM: number;
  maxElevM: number;
}

export interface OsmTerrainBuildResult {
  group: THREE.Group;
  stats: OsmTerrainStats;
  waterChannels: OsmWaterChannel[];
  dispose: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2d(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2d(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2d(ix, iz);
  const b = hash2d(ix + 1, iz);
  const c = hash2d(ix, iz + 1);
  const d = hash2d(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

function fbm2d(x: number, z: number): number {
  let sum = 0;
  let amp = 0.52;
  let freq = 1;
  for (let i = 0; i < 3; i++) {
    sum += valueNoise2d(x * freq, z * freq) * amp;
    freq *= 2.07;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Classifies North-Indian corridor terrain biome from absolute elevation ASL and world coordinates.
 * Guarantees zero pine-biome artifacts on plains/foothills below 800 m ASL.
 */
export function classifyCorridorBiome(
  absElevM: number,
  _x: number,
  _z: number
): CorridorTerrainBiome {
  if (absElevM >= 800) return 'kasauli_pine_ridge';
  if (absElevM >= 520) return 'shivalik_foothills';
  if (absElevM >= 340) return 'chandigarh_terrace';
  return 'haryana_plains';
}

interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

function hexToLinearRgb(hex: number): RgbTuple {
  const c = new THREE.Color(hex);
  return { r: c.r, g: c.g, b: c.b };
}

function lerpRgb(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  const k = clamp(t, 0, 1);
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

// Natural, non-neon North-Indian ground palettes (calibrated sRGB -> linear via THREE.Color)
const PALETTE = {
  // Haryana alluvial irrigated plains (wheat, mustard, dry stubble, dark loam, dusty berm)
  wheatDeep: hexToLinearRgb(0x3f592c),
  cropSage: hexToLinearRgb(0x526b34),
  mustardOchre: hexToLinearRgb(0xb29836),
  dryStubble: hexToLinearRgb(0x8c784b),
  alluvialLoam: hexToLinearRgb(0x5a4835),
  fieldBund: hexToLinearRgb(0x3a4029),
  roadsideBerm: hexToLinearRgb(0x6e664d),

  // Chandigarh Shivalik piedmont terrace
  chdLawn: hexToLinearRgb(0x455e34),
  chdDryGrass: hexToLinearRgb(0x6e7045),
  chdLoam: hexToLinearRgb(0x786750),

  // Shivalik foothills (520..800m)
  foothillOlive: hexToLinearRgb(0x5e663b),
  foothillScrub: hexToLinearRgb(0x394d2c),
  shivalikSandstone: hexToLinearRgb(0x7d6c55),
  shivalikShale: hexToLinearRgb(0x544e45),

  // Kasauli pine ridge (>= 800m)
  pineDuff: hexToLinearRgb(0x283a22),
  pineMoss: hexToLinearRgb(0x394d2c),
  ridgeClearing: hexToLinearRgb(0x545e36),
  kasauliSlate: hexToLinearRgb(0x5c554b),
  kasauliCliff: hexToLinearRgb(0x756a5a),

  // Riverbed cobble & damp silt
  riverCobble: hexToLinearRgb(0x655e54),
  dampBank: hexToLinearRgb(0x444434),
};

function computeNaturalTerrainColor(
  biome: CorridorTerrainBiome,
  wx: number,
  wz: number,
  absDistFromRoadM: number,
  slopeTan: number,
  isGorgeBank: boolean,
  isRiverBed: boolean
): RgbTuple {
  const macro = fbm2d(wx * 0.0085, wz * 0.0085);
  const micro = fbm2d(wx * 0.045 + 11.3, wz * 0.045 - 7.1);

  if (isRiverBed) {
    return lerpRgb(PALETTE.riverCobble, PALETTE.dampBank, macro * 0.7);
  }

  let base: RgbTuple;
  if (biome === 'haryana_plains') {
    // Rotated rectangular agricultural plot mosaic (~72m x 54m)
    const rx = wx * 0.88 + wz * 0.47;
    const rz = -wx * 0.47 + wz * 0.88;
    const cellW = 72;
    const cellH = 54;
    const cx = Math.floor(rx / cellW);
    const cz = Math.floor(rz / cellH);
    const fx = (rx / cellW) - cx;
    const fz = (rz / cellH) - cz;
    const parcelHash = hash2d(cx + 13, cz - 29);

    if (parcelHash < 0.28) {
      base = lerpRgb(PALETTE.wheatDeep, PALETTE.cropSage, macro);
    } else if (parcelHash < 0.52) {
      base = lerpRgb(PALETTE.cropSage, PALETTE.dryStubble, macro * 0.75);
    } else if (parcelHash < 0.68) {
      base = lerpRgb(PALETTE.mustardOchre, PALETTE.cropSage, 0.25 + macro * 0.35);
    } else if (parcelHash < 0.84) {
      base = lerpRgb(PALETTE.dryStubble, PALETTE.alluvialLoam, macro * 0.65);
    } else {
      base = lerpRgb(PALETTE.alluvialLoam, PALETTE.roadsideBerm, macro * 0.8);
    }

    // Raised field bund edges between agricultural plots
    const edgeDist = Math.min(fx, 1 - fx, fz, 1 - fz);
    if (edgeDist < 0.055) {
      base = lerpRgb(base, PALETTE.fieldBund, (1 - edgeDist / 0.055) * 0.65);
    }
  } else if (biome === 'chandigarh_terrace') {
    base = lerpRgb(PALETTE.chdLawn, PALETTE.chdDryGrass, macro);
    base = lerpRgb(base, PALETTE.chdLoam, smoothstep(0.55, 0.88, micro) * 0.45);
  } else if (biome === 'shivalik_foothills') {
    base = lerpRgb(PALETTE.foothillScrub, PALETTE.foothillOlive, macro);
    base = lerpRgb(base, PALETTE.roadsideBerm, smoothstep(0.62, 0.9, micro) * 0.28);
  } else {
    base = lerpRgb(PALETTE.pineDuff, PALETTE.pineMoss, macro);
    base = lerpRgb(base, PALETTE.ridgeClearing, smoothstep(0.58, 0.88, micro) * 0.55);
  }

  // Natural gravel/berm transition near highway toe
  const vergeBlend = (1 - smoothstep(1.5, 11.0, absDistFromRoadM)) * 0.52;
  base = lerpRgb(base, PALETTE.roadsideBerm, vergeBlend);

  // Steep cut-banks & gorge walls expose Shivalik sandstone / Kasauli slate rock
  const rockThreshold = absDistFromRoadM < 14 ? 0.44 : 0.64;
  const rockMix = smoothstep(rockThreshold, rockThreshold + 0.34, slopeTan);
  if (rockMix > 0.01) {
    const rockA =
      biome === 'kasauli_pine_ridge' ? PALETTE.kasauliSlate : PALETTE.shivalikShale;
    const rockB =
      biome === 'kasauli_pine_ridge' ? PALETTE.kasauliCliff : PALETTE.shivalikSandstone;
    const rockCol = lerpRgb(rockA, rockB, macro * 0.65 + micro * 0.35);
    base = lerpRgb(base, rockCol, clamp(rockMix * 0.88, 0, 0.90));
  }

  if (isGorgeBank) {
    base = lerpRgb(base, PALETTE.dampBank, 0.45);
  }

  return base;
}

export interface CrossSectionSampleContext {
  sM: number;
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  lanes: number;
  laneWidthM: number;
  highway: string;
  direction: 'forward' | 'reverse' | 'bidirectional';
  isRamp: boolean;
  bridge: boolean;
  tunnel: boolean;
  bridgeBlend: number;
  tunnelCoverBlend: number;
  originElevM: number;
  prevSm?: number;
  nextSm?: number;
  /** Optional smoothed lateral direction for far off-road wings */
  farRx?: number;
  farRz?: number;
}

/**
 * Pure geomorphology + highway cut/fill cross-section generator.
 * Deterministic for any road sample; cleanly unit-tested without WebGL/DOM.
 */
export function computeCorridorCrossSectionProfile(
  ctx: CrossSectionSampleContext
): OsmTerrainCrossSectionResult {
  const cross = resolveRoadCrossSection(
    ctx.lanes,
    ctx.laneWidthM,
    ctx.highway,
    ctx.direction,
    ctx.isRamp
  );
  const absElevM = ctx.originElevM + ctx.y;
  const biome = classifyCorridorBiome(absElevM, ctx.x, ctx.z);

  const curbW = OSM_ROAD_BUILDER_CONFIG.curbWidthM;
  const medW = cross.hasSideMedianEdge ? OSM_ROAD_BUILDER_CONFIG.median.widthM : 0;
  const tunCfg = OSM_ROAD_BUILDER_CONFIG.tunnel;

  const uBedL = cross.leftShoulderOuterU + 0.32;
  const uBedR = cross.rightShoulderOuterU - 0.32;
  const uToeL = cross.leftShoulderOuterU - curbW - 1.55;
  const uToeR = cross.rightShoulderOuterU + medW + curbW + 1.55;

  // Smooth lateral direction for outer wings avoids sharp bend pinching
  const farRx = ctx.farRx ?? ctx.rx;
  const farRz = ctx.farRz ?? ctx.rz;

  // Determine natural hillside slope direction smoothly from world position
  const slopeWave =
    Math.sin(ctx.x * 0.0024 + ctx.z * 0.0021) +
    0.45 * Math.cos(ctx.z * 0.0042 - ctx.x * 0.0017);
  const hillSide: -1 | 1 = slopeWave >= 0 ? -1 : 1;

  // Relief scales naturally by biome: gentle agricultural plains vs steep Shivalik/Kasauli ridges
  const hillIntensity =
    biome === 'haryana_plains'
      ? 0.04
      : biome === 'chandigarh_terrace'
        ? 0.26
        : biome === 'shivalik_foothills'
          ? 0.78
          : 1.15;

  const slopeSign = hillSide < 0 ? -1 : 1; // uphill = negative u if hillSide=-1
  const slopeMagnitude = Math.min(1, Math.abs(slopeWave) / 0.45);
  const cutIntensity =
    hillIntensity * (0.55 + 0.45 * Math.abs(Math.sin(ctx.sM * 0.0052 + 0.8))) * slopeMagnitude;

  const expectedCutDepthM =
    !ctx.bridge && !ctx.tunnel && hillIntensity >= 0.45 && slopeMagnitude >= 0.45
      ? 4.2 * cutIntensity
      : 0;
  const expectedFillDropM =
    !ctx.bridge && !ctx.tunnel && hillIntensity >= 0.45 && slopeMagnitude >= 0.45
      ? 4.8 * cutIntensity
      : 0;

  const hasCutBank = expectedCutDepthM >= 1.8;
  const hasVDrain = hasCutBank;
  const hasRetainingWall = expectedFillDropM >= 2.0;
  const isBridgeGorge = ctx.bridge || ctx.bridgeBlend > 0.12;
  const isTunnelRidge = ctx.tunnel || ctx.tunnelCoverBlend > 0.08;

  // 19 monotonically ordered lateral offsets (denser near cut/fill hillsides for organic crags)
  const lateralOffsets: number[] = [
    uToeL - 240,
    uToeL - 125,
    uToeL - 65,
    uToeL - 34,
    uToeL - 17,
    uToeL - 8.5,
    uToeL - 3.6,
    uToeL,
    uBedL,
    0,
    uBedR,
    uToeR,
    uToeR + 3.6,
    uToeR + 8.5,
    uToeR + 17,
    uToeR + 34,
    uToeR + 65,
    uToeR + 125,
    uToeR + 240,
  ];

  const rawHeights: number[] = [];
  const worldPositions: Array<{ wx: number; wz: number; distRoad: number; u: number }> = [];

  const gorgeDepthM = 13.8 * ctx.bridgeBlend;
  let tunnelRoofY: number | null = null;
  if (ctx.tunnel || ctx.tunnelCoverBlend > 0.01) {
    const roofMacro = fbm2d(ctx.x * 0.0055, ctx.z * 0.0055) - 0.5;
    const minRoof = ctx.y + tunCfg.archClearHeightM + tunCfg.shellThicknessM + 0.65;
    const fullRoof =
      ctx.y +
      tunCfg.archClearHeightM +
      tunCfg.shellThicknessM +
      4.5 +
      Math.max(0, roofMacro * 4.5);
    tunnelRoofY = lerp(minRoof, fullRoof, Math.max(ctx.tunnelCoverBlend, 0.1));
  }

  for (let k = 0; k < lateralOffsets.length; k++) {
    const u = lateralOffsets[k];
    const wingWeight = smoothstep(14, 48, Math.abs(u));
    const useRx = lerp(ctx.rx, farRx, wingWeight);
    const useRz = lerp(ctx.rz, farRz, wingWeight);
    const lenR = Math.hypot(useRx, useRz) || 1;
    const rxNorm = useRx / lenR;
    const rzNorm = useRz / lenR;

    const wx = ctx.x + rxNorm * u;
    const wz = ctx.z + rzNorm * u;
    const distOut = u < 0 ? Math.max(0, uBedL - u) : Math.max(0, u - uBedR);
    worldPositions.push({ wx, wz, distRoad: distOut, u });

    const macroN = fbm2d(wx * 0.0055, wz * 0.0055) - 0.5;
    const spurN = fbm2d(wx * 0.017 + 7.2, wz * 0.017 - 4.3) - 0.5;

    // 1. Base under-roadbed height tucked cleanly 0.36m below asphalt/shoulders
    let h = ctx.y - 0.36;

    // 2. Plains agricultural micro-undulations vs foothill/mountain cross-slope
    if (biome === 'haryana_plains') {
      const clear = smoothstep(4, 24, distOut);
      const undulation = macroN * 2.4 + spurN * 0.9;
      h = ctx.y - 0.36 - 0.45 * smoothstep(0, 6, distOut) + undulation * clear;
    } else if (biome === 'chandigarh_terrace') {
      const clear = smoothstep(2, 18, distOut);
      const sideBias = u * -slopeSign * 0.065 * slopeMagnitude;
      h =
        ctx.y -
        0.36 -
        0.55 * smoothstep(0, 5, distOut) +
        (clamp(sideBias, -14, 18) + macroN * 5.2 + spurN * 1.8) * clear;
    } else {
      // Smooth continuous uphill-to-downhill blend (0..1) eliminates shear cliffs when slopeWave crosses 0
      const uphillFrac = smoothstep(-0.45, 0.45, u < 0 ? slopeWave : -slopeWave);
      const distOutsideToe =
        u < uToeL ? uToeL - u : u > uToeR ? u - uToeR : 0;

      if (Math.abs(u) <= Math.abs(uBedL) + 0.05 && u >= uBedL && u <= uBedR) {
        h = ctx.y - 0.36;
      } else if (distOutsideToe <= 0.01) {
        const toeFrac = smoothstep(0, 2.2, distOut);
        const cutGutterY = ctx.y - lerp(0.36, 0.32, toeFrac);
        const drop = hasRetainingWall ? Math.min(3.4, expectedFillDropM * 0.72) : 1.55;
        const fillDropY = ctx.y - lerp(0.36, drop, toeFrac);
        h = lerp(fillDropY, cutGutterY, uphillFrac);
      } else {
        // Uphill cut-bank & forested mountain slope
        const cutZone = smoothstep(0, 11.5, distOutsideToe);
        const ridgeZone = smoothstep(8, 120, distOutsideToe);
        const cutClimb = cutZone * (7.5 + 8.5 * Math.max(0.25, cutIntensity));
        const mountainClimb = ridgeZone * (22 + 34 * hillIntensity);
        const upNoise = (macroN * 14 + spurN * 5.5) * smoothstep(3, 28, distOutsideToe);
        const uphillY = ctx.y - 0.15 + cutClimb + mountainClimb + upNoise;

        // Downhill valley / gorge drop with counter-ridge
        const wallDrop = hasRetainingWall ? Math.min(3.4, expectedFillDropM * 0.72) : 1.55;
        const nearDrop = smoothstep(0, 22, distOutsideToe) * (6.5 + 9.5 * Math.max(0.25, cutIntensity));
        const valleyDrop = smoothstep(14, 145, distOutsideToe) * (16 + 26 * hillIntensity);
        const counterRise = smoothstep(115, 245, distOutsideToe) * (14 + 18 * hillIntensity);
        const downNoise = (macroN * 12 + spurN * 4.5) * smoothstep(4, 30, distOutsideToe);
        const downhillY = ctx.y - wallDrop - nearDrop - valleyDrop + counterRise + downNoise;

        h = lerp(downhillY, uphillY, uphillFrac);
      }
    }

    // 3. Bridge Gorge Carving: carve a complete cross-ridge river canyon beneath viaduct piers
    if (ctx.bridgeBlend > 0.001) {
      const canyonFloorY = ctx.y - gorgeDepthM;
      const sideBankLift = smoothstep(18, 125, Math.abs(u)) * 16.0;
      const riverCanyonTarget = canyonFloorY + sideBankLift;
      const canyonInfluence = (1 - smoothstep(45, 145, Math.abs(u))) * ctx.bridgeBlend;
      h = lerp(h, Math.min(h, riverCanyonTarget), canyonInfluence);
      if (Math.abs(u) <= Math.max(Math.abs(uToeL), Math.abs(uToeR)) + 16) {
        h = Math.min(h, lerp(h, canyonFloorY, ctx.bridgeBlend));
      }
    }

    // 4. Tunnel Corridor: keep inner roadway 100% open below floor; raise lateral mountain massif flanks
    // (Tunnel roof overburden ridge is emitted as a dedicated overhead cap above the tunnel arch shell)
    if (ctx.tunnel || ctx.tunnelCoverBlend > 0.001) {
      const innerHalf = cross.tunnelInnerWallHalfU;
      const flankClear = Math.abs(u) > innerHalf + 1.8;
      const massifProfile =
        tunCfg.archClearHeightM +
        tunCfg.portalOverhangTopM +
        2.2 +
        smoothstep(0, 75, Math.abs(u)) * 16 +
        macroN * 6.5 +
        spurN * 2.5;
      if (flankClear) {
        const flankBlend = Math.max(ctx.tunnelCoverBlend, ctx.tunnel ? 0.88 : 0);
        h = Math.max(h, lerp(h, ctx.y + massifProfile, flankBlend));
      } else {
        // Keep interior roadway clear under the tunnel floor from entrance portal to exit portal
        h = Math.min(h, ctx.y - 0.42);
      }
    }

    rawHeights.push(h);
  }

  // Compute local lateral slopes & vertex colors
  const points: OsmTerrainCrossSectionPoint[] = [];
  for (let k = 0; k < lateralOffsets.length; k++) {
    const wp = worldPositions[k];
    const hPrev = k > 0 ? rawHeights[k - 1] : rawHeights[k];
    const hNext = k < rawHeights.length - 1 ? rawHeights[k + 1] : rawHeights[k];
    const uPrev = k > 0 ? lateralOffsets[k - 1] : lateralOffsets[k];
    const uNext = k < lateralOffsets.length - 1 ? lateralOffsets[k + 1] : lateralOffsets[k];
    const du = Math.max(0.5, uNext - uPrev);
    const slopeTan = Math.abs(hNext - hPrev) / du;
    const isGorgeBank = isBridgeGorge && Math.abs(wp.u) < 42;
    const isRiverBed = isBridgeGorge && Math.abs(wp.u) < 16 && rawHeights[k] < ctx.y - 6.5;

    const rgb = computeNaturalTerrainColor(
      biome,
      wp.wx,
      wp.wz,
      wp.distRoad,
      slopeTan,
      isGorgeBank,
      isRiverBed
    );

    points.push({
      lateralU: wp.u,
      x: wp.wx,
      y: rawHeights[k],
      z: wp.wz,
      r: rgb.r,
      g: rgb.g,
      b: rgb.b,
      slopeFactor: clamp(slopeTan, 0, 2),
    });
  }

  return {
    biome,
    absElevM,
    hillSide,
    slopeWave,
    cutDepthM: Number(expectedCutDepthM.toFixed(2)),
    fillDropM: Number(expectedFillDropM.toFixed(2)),
    hasCutBank,
    hasVDrain,
    hasRetainingWall,
    isBridgeGorge,
    isTunnelRidge,
    tunnelRoofY,
    points,
  };
}

/**
 * Generates realistic river & mountain gorge water channels beneath OSM bridges
 * and along deep hill valley runs.
 */
export function detectWaterChannels(
  paths: OsmSampledPath[],
  route: NormalizedRouteData
): OsmWaterChannel[] {
  const channels: OsmWaterChannel[] = [];
  const originElevM = route.origin.elevM;

  // 1. River/stream passing underneath each bridge span
  let bridgeCounter = 0;
  for (const path of paths) {
    if (path.isRamp || path.samples.length < 3) continue;
    let runStart = -1;
    for (let i = 0; i <= path.samples.length; i++) {
      const isBr = i < path.samples.length && path.samples[i].bridge && !path.samples[i].tunnel;
      if (isBr && runStart < 0) {
        runStart = i;
      } else if (!isBr && runStart >= 0) {
        const midIdx = Math.floor((runStart + i - 1) * 0.5);
        const s = path.samples[midIdx];
        const spanLen = path.samples[i - 1].sM - path.samples[runStart].sM;
        const halfWidth = clamp(16 + spanLen * 0.12, 18, 32);
        const waterY = s.y - 7.8;

        // Flow crosses diagonally (~74 deg) underneath the bridge with gentle meander
        const flowDirX = s.rx * 0.94 + s.tx * 0.34;
        const flowDirZ = s.rz * 0.94 + s.tz * 0.34;
        const perpX = -flowDirZ;
        const perpZ = flowDirX;

        const pts: Array<{ x: number; y: number; z: number; halfWidthM: number }> = [];
        const segs = 14;
        const halfReachM = 175;
        for (let k = 0; k <= segs; k++) {
          const t = (k / segs) * 2 - 1; // -1 .. +1
          const along = t * halfReachM;
          const meander = Math.sin(t * Math.PI * 1.4 + bridgeCounter) * 14;
          pts.push({
            x: s.x + flowDirX * along + perpX * meander,
            y: waterY - Math.abs(t) * 0.4,
            z: s.z + flowDirZ * along + perpZ * meander,
            halfWidthM: halfWidth * (0.88 + 0.22 * Math.cos(t * 2.1)),
          });
        }
        channels.push({
          id: `bridge_river_${++bridgeCounter}`,
          kind: 'bridge_river',
          points: pts,
        });
        runStart = -1;
      }
    }
  }

  // 2. Continuous foothill/Kasauli gorge stream nestled inside consistent downhill valley troughs (>= 520m ASL)
  const primary = paths[0];
  if (primary && primary.samples.length >= 8) {
    let valleyPts: Array<{ x: number; y: number; z: number; halfWidthM: number }> = [];
    let currentSide: -1 | 1 | null = null;
    for (let i = 0; i < primary.samples.length; i += 2) {
      const s = primary.samples[i];
      const absElevM = originElevM + s.y;
      const slopeWave =
        Math.sin(s.x * 0.0024 + s.z * 0.0021) +
        0.45 * Math.cos(s.z * 0.0042 - s.x * 0.0017);
      const hillSide: -1 | 1 = slopeWave >= 0 ? -1 : 1;
      const sideMatches = currentSide === null || currentSide === hillSide;
      const deepValleyBasin = Math.abs(slopeWave) >= 0.52;

      if (absElevM >= 520 && deepValleyBasin && !s.tunnel && !s.bridge && sideMatches) {
        currentSide = hillSide;
        const downhillSign = -hillSide;
        const valleyOffsetM = downhillSign * 96;
        // Valley floor in computeCorridorCrossSectionProfile drops ~24-32m below road at u ~ 96m
        valleyPts.push({
          x: s.x + s.rx * valleyOffsetM,
          y: s.y - 24.5,
          z: s.z + s.rz * valleyOffsetM,
          halfWidthM: 9.0 + 2.5 * Math.sin(s.sM * 0.02),
        });
      } else {
        if (valleyPts.length >= 4) {
          channels.push({
            id: `gorge_stream_${channels.length + 1}`,
            kind: 'gorge_stream',
            points: valleyPts,
          });
        }
        valleyPts = [];
        currentSide = null;
      }
    }
    if (valleyPts.length >= 4) {
      channels.push({
        id: `gorge_stream_${channels.length + 1}`,
        kind: 'gorge_stream',
        points: valleyPts,
      });
    }
  }

  return channels;
}

class TerrainChunkAccumulator {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  addVertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    r = 1,
    g = 1,
    b = 1
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    this.colors.push(r, g, b);
    return idx;
  }

  addQuad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  toBufferGeometry(recomputeNormals = false): THREE.BufferGeometry | null {
    if (this.indices.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    if (recomputeNormals) {
      geo.computeVertexNormals();
    }
    return geo;
  }
}

function makeNeutralTerrainMicroTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#dcdcd6';
  ctx.fillRect(0, 0, size, size);

  let seed = 7331;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 4500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 3 + rand() * 9;
    const ang = (rand() - 0.5) * 0.9;
    ctx.strokeStyle =
      rand() > 0.5 ? 'rgba(248, 244, 232, 0.08)' : 'rgba(118, 114, 102, 0.09)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  for (let i = 0; i < 24000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 1.4;
    ctx.fillStyle =
      rand() > 0.48 ? 'rgba(92, 88, 78, 0.14)' : 'rgba(252, 250, 242, 0.14)';
    ctx.fillRect(x, y, s, s);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

function makeTerrainSlopeNormalTexture(anisotropy: number): THREE.DataTexture {
  const size = 256;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      const a = Math.sin(nx * Math.PI * 4) * Math.cos(ny * Math.PI * 4) * 0.35;
      const b = fbm2d(nx * 14, ny * 14) * 0.65;
      heights[y * size + x] = a + b;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const sampleH = (x: number, y: number) =>
    heights[((y % size) + size) % size * size + (((x % size) + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sampleH(x + 1, y) - sampleH(x - 1, y)) * 2.4;
      const dy = (sampleH(x, y + 1) - sampleH(x, y - 1)) * 2.4;
      const inv = 1 / Math.hypot(-dx, -dy, 1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((-dx * inv) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((-dy * inv) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function computeSpanBlendDistances(
  samples: OsmSampledPath['samples'],
  predicate: (s: OsmSampledPath['samples'][number]) => boolean,
  bridgeFadeM: number,
  tunnelPortalClearM: number,
  tunnelOverburdenRampM: number
): Array<{ bridgeBlend: number; tunnelCoverBlend: number }> {
  const n = samples.length;
  const result = samples.map(() => ({ bridgeBlend: 0, tunnelCoverBlend: 0 }));

  // Bridge blend: 1 inside bridge, fading to 0 within bridgeFadeM outside abutments
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    if (s.bridge && !s.tunnel) {
      result[i].bridgeBlend = 1;
      continue;
    }
    let minD = Infinity;
    for (let j = i - 1; j >= 0; j--) {
      const d = s.sM - samples[j].sM;
      if (d > bridgeFadeM) break;
      if (samples[j].bridge && !samples[j].tunnel) {
        minD = Math.min(minD, d);
        break;
      }
    }
    for (let j = i + 1; j < n; j++) {
      const d = samples[j].sM - s.sM;
      if (d > bridgeFadeM) break;
      if (samples[j].bridge && !samples[j].tunnel) {
        minD = Math.min(minD, d);
        break;
      }
    }
    if (minD < bridgeFadeM) {
      result[i].bridgeBlend = 1 - smoothstep(0, bridgeFadeM, minD);
    }
  }

  // Tunnel overburden blend: 0 right at portal mouth (< tunnelPortalClearM), rising smoothly to 1 inside
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    if (!predicate(s)) continue;
    let distFromEntry = s.sM - samples[0].sM;
    for (let j = i - 1; j >= 0; j--) {
      if (!predicate(samples[j])) {
        distFromEntry = s.sM - samples[j + 1].sM;
        break;
      }
    }
    let distToExit = samples[n - 1].sM - s.sM;
    for (let j = i + 1; j < n; j++) {
      if (!predicate(samples[j])) {
        distToExit = samples[j - 1].sM - s.sM;
        break;
      }
    }
    const edgeDist = Math.min(distFromEntry, distToExit);
    result[i].tunnelCoverBlend = smoothstep(
      tunnelPortalClearM,
      tunnelPortalClearM + tunnelOverburdenRampM,
      edgeDist
    );
  }

  return result;
}

/**
 * Generates seamless OpenStreetMap corridor terrain, natural North-Indian biome surfaces,
 * rocky cut-banks, roadside V-drains, dry-stone retaining walls, bridge gorges, tunnel ridges,
 * and sky-reflecting Fresnel river/stream surfaces.
 */
export function buildTerrainFromRouteData(
  route: NormalizedRouteData,
  paths: OsmSampledPath[],
  options?: {
    isSoftwareGl?: boolean;
    skyDomeUniforms?: AtmosphericSkyUniforms;
    heightFogUniforms?: HeightFogUniforms;
  }
): OsmTerrainBuildResult {
  const isSoftwareGl = options?.isSoftwareGl ?? false;
  const anisotropy = isSoftwareGl ? 1 : 8;
  const group = new THREE.Group();
  group.name = 'OSMTerrainCorridor';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const microTex = makeNeutralTerrainMicroTexture(anisotropy);
  const terrainNormalTex = makeTerrainSlopeNormalTexture(anisotropy);
  const stoneTex = makeDryStoneMasonryTexture(anisotropy);
  stoneTex.repeat.set(1, 1);
  textures.push(microTex, terrainNormalTex, stoneTex);

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: microTex,
    normalMap: terrainNormalTex,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.9,
    metalness: 0.02,
    vertexColors: true,
    side: THREE.FrontSide,
  });

  const retainingMat = new THREE.MeshStandardMaterial({
    color: 0xd6cfc2,
    map: stoneTex,
    roughness: 0.92,
    metalness: 0.03,
    vertexColors: true,
  });

  const drainMat = new THREE.MeshStandardMaterial({
    color: 0x9ca3af,
    roughness: 0.86,
    metalness: 0.04,
    vertexColors: true,
  });

  const waterMat =
    options?.skyDomeUniforms && options?.heightFogUniforms
      ? createRealisticWaterMaterial(options.skyDomeUniforms, options.heightFogUniforms)
      : new THREE.MeshStandardMaterial({
          color: 0x1d4d4f,
          roughness: 0.12,
          metalness: 0.25,
          transparent: true,
          opacity: 0.88,
          side: THREE.DoubleSide,
        });

  if (options?.heightFogUniforms) {
    attachTerrainDetailAndFogShader(terrainMat, options.heightFogUniforms);
    attachHeightFogShader(retainingMat, options.heightFogUniforms);
    attachHeightFogShader(drainMat, options.heightFogUniforms);
  }

  materials.push(terrainMat, retainingMat, drainMat, waterMat);

  // Spatial index of all road samples so terrain never pokes through adjacent carriageways/ramps
  const cellSize = 36;
  interface SpatialRoadNode {
    pathId: string;
    x: number;
    y: number;
    z: number;
    halfClearW: number;
    bridge: boolean;
    tunnel: boolean;
  }
  const roadGrid = new Map<string, SpatialRoadNode[]>();
  for (const path of paths) {
    for (const s of path.samples) {
      const halfW = s.roadWidthM * 0.5 + 3.4;
      const gx = Math.floor(s.x / cellSize);
      const gz = Math.floor(s.z / cellSize);
      const key = `${gx},${gz}`;
      let list = roadGrid.get(key);
      if (!list) {
        list = [];
        roadGrid.set(key, list);
      }
      list.push({
        pathId: path.id,
        x: s.x,
        y: s.y,
        z: s.z,
        halfClearW: halfW,
        bridge: s.bridge,
        tunnel: s.tunnel,
      });
    }
  }

  const suppressUnderOtherRoads = (
    currentPathId: string,
    wx: number,
    wz: number,
    wy: number
  ): number => {
    const gx = Math.floor(wx / cellSize);
    const gz = Math.floor(wz / cellSize);
    let outY = wy;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = roadGrid.get(`${gx + ox},${gz + oz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const n = list[i];
          if (n.pathId === currentPathId || n.bridge || n.tunnel) continue;
          const d = Math.hypot(wx - n.x, wz - n.z);
          if (d < n.halfClearW + 2.5) {
            const target = n.y - 0.38;
            if (outY > target) {
              const t = 1 - smoothstep(n.halfClearW - 0.5, n.halfClearW + 2.5, d);
              outY = lerp(outY, target, t);
            }
          }
        }
      }
    }
    return outY;
  };

  const terrainAcc = new TerrainChunkAccumulator();
  const retainingAcc = new TerrainChunkAccumulator();
  const drainAcc = new TerrainChunkAccumulator();
  const waterAcc = new TerrainChunkAccumulator();

  let corridorLengthM = 0;
  let cutBankMeters = 0;
  let retainingWallMeters = 0;
  let vDrainMeters = 0;
  let bridgeGorgeCount = 0;
  let tunnelRidgeCount = 0;
  let minElevM = Infinity;
  let maxElevM = -Infinity;

  // Build wide corridor terrain along non-ramp carriageways (or ramps if no main path exists)
  const mainPaths = paths.filter((p) => !p.isRamp);
  const terrainPaths = mainPaths.length > 0 ? mainPaths : paths;

  for (const path of terrainPaths) {
    if (path.samples.length < 2) continue;
    corridorLengthM += path.totalLengthM;

    const blends = computeSpanBlendDistances(
      path.samples,
      (s) => s.tunnel,
      24,
      3.5,
      11.0
    );

    const ringStep = path.samples.length > 900 ? 2 : 1;
    const ringIndices: number[] = [];
    for (let i = 0; i < path.samples.length; i += ringStep) {
      ringIndices.push(i);
    }
    if (ringIndices[ringIndices.length - 1] !== path.samples.length - 1) {
      ringIndices.push(path.samples.length - 1);
    }

    const profiles: OsmTerrainCrossSectionResult[] = [];
    const ringSamples: OsmSampledPath['samples'] = [];

    // Count contiguous bridge gorges & tunnel ridges
    let inBridge = false;
    let inTunnel = false;
    for (const s of path.samples) {
      if (s.bridge && !s.tunnel && !inBridge) {
        inBridge = true;
        bridgeGorgeCount++;
      } else if ((!s.bridge || s.tunnel) && inBridge) {
        inBridge = false;
      }
      if (s.tunnel && !inTunnel) {
        inTunnel = true;
        tunnelRidgeCount++;
      } else if (!s.tunnel && inTunnel) {
        inTunnel = false;
      }
    }

    for (let rIdx = 0; rIdx < ringIndices.length; rIdx++) {
      const idx = ringIndices[rIdx];
      const s = path.samples[idx];
      // Smoothed lateral vector for outer wings to avoid pinch folds on tight hairpins
      let avgRx = 0;
      let avgRz = 0;
      const win = 5;
      for (let w = -win; w <= win; w++) {
        const wi = clamp(idx + w, 0, path.samples.length - 1);
        avgRx += path.samples[wi].rx;
        avgRz += path.samples[wi].rz;
      }
      const avgLen = Math.hypot(avgRx, avgRz) || 1;

      const prof = computeCorridorCrossSectionProfile({
        sM: s.sM,
        x: s.x,
        y: s.y,
        z: s.z,
        rx: s.rx,
        rz: s.rz,
        lanes: s.lanes,
        laneWidthM: s.laneWidthM,
        highway: s.highway,
        direction: path.direction,
        isRamp: path.isRamp,
        bridge: s.bridge,
        tunnel: s.tunnel,
        bridgeBlend: blends[idx].bridgeBlend,
        tunnelCoverBlend: blends[idx].tunnelCoverBlend,
        originElevM: route.origin.elevM,
        farRx: avgRx / avgLen,
        farRz: avgRz / avgLen,
      });

      // Suppress under other carriageways/ramps and enforce curve forward monotonicity on wings
      for (let col = 0; col < prof.points.length; col++) {
        const pt = prof.points[col];
        if (Math.abs(pt.lateralU) > 12) {
          pt.y = suppressUnderOtherRoads(path.id, pt.x, pt.z, pt.y);
        }
        if (rIdx > 0 && Math.abs(pt.lateralU) > 22) {
          const prevPt = profiles[rIdx - 1].points[col];
          const fwdDot = (pt.x - prevPt.x) * s.tx + (pt.z - prevPt.z) * s.tz;
          if (fwdDot < 0.25) {
            const push = 0.25 - fwdDot;
            pt.x += s.tx * push;
            pt.z += s.tz * push;
          }
        }
        const absY = route.origin.elevM + pt.y;
        if (absY < minElevM) minElevM = absY;
        if (absY > maxElevM) maxElevM = absY;
      }

      profiles.push(prof);
      ringSamples.push(s);
    }

    // Emit terrain mesh rings (world-space UVs so textures never stretch or tile tightly)
    const ringVertIndices: number[][] = [];
    for (let rIdx = 0; rIdx < profiles.length; rIdx++) {
      const prof = profiles[rIdx];
      const vRow: number[] = [];
      for (let col = 0; col < prof.points.length; col++) {
        const pt = prof.points[col];
        vRow.push(
          terrainAcc.addVertex(
            pt.x,
            pt.y,
            pt.z,
            0,
            1,
            0,
            pt.x * 0.075,
            pt.z * 0.075,
            pt.r,
            pt.g,
            pt.b
          )
        );
      }
      ringVertIndices.push(vRow);
    }

    for (let rIdx = 0; rIdx < ringVertIndices.length - 1; rIdx++) {
      const rowA = ringVertIndices[rIdx];
      const rowB = ringVertIndices[rIdx + 1];
      for (let col = 0; col < rowA.length - 1; col++) {
        // Counter-clockwise upward-facing quad: A[col] -> A[col+1] -> B[col+1] -> B[col]
        terrainAcc.addQuad(rowA[col], rowA[col + 1], rowB[col + 1], rowB[col]);
      }

      const s0 = ringSamples[rIdx];
      const s1 = ringSamples[rIdx + 1];
      const segLen = Math.max(0.1, s1.sM - s0.sM);
      const p0 = profiles[rIdx];
      const p1 = profiles[rIdx + 1];

      if (p0.hasCutBank && p1.hasCutBank && p0.hillSide === p1.hillSide) {
        cutBankMeters += segLen;
      }

      // Concrete roadside V-drain channel along uphill cut-bank toe
      if (
        p0.hasVDrain &&
        p1.hasVDrain &&
        p0.hillSide === p1.hillSide &&
        !s0.bridge &&
        !s1.bridge &&
        !s0.tunnel &&
        !s1.tunnel
      ) {
        vDrainMeters += segLen;
        const c0 = resolveRoadCrossSection(
          s0.lanes,
          s0.laneWidthM,
          s0.highway,
          path.direction,
          path.isRamp
        );
        const c1 = resolveRoadCrossSection(
          s1.lanes,
          s1.laneWidthM,
          s1.highway,
          path.direction,
          path.isRamp
        );
        const side = p0.hillSide; // -1 = left uphill, +1 = right uphill
        const base0 = side < 0 ? c0.leftShoulderOuterU - 0.35 : c0.rightShoulderOuterU + 0.35;
        const base1 = side < 0 ? c1.leftShoulderOuterU - 0.35 : c1.rightShoulderOuterU + 0.35;
        const dIn0 = base0 + side * 0.55;
        const dMid0 = base0 + side * 1.15;
        const dOut0 = base0 + side * 1.75;
        const dIn1 = base1 + side * 0.55;
        const dMid1 = base1 + side * 1.15;
        const dOut1 = base1 + side * 1.75;

        const u0 = s0.sM * 0.25;
        const u1 = s1.sM * 0.25;

        const addDrainStrip = (
          ua0: number,
          ha0: number,
          ub0: number,
          hb0: number,
          ua1: number,
          ha1: number,
          ub1: number,
          hb1: number
        ) => {
          const a = drainAcc.addVertex(
            s0.x + s0.rx * ua0,
            s0.y + ha0,
            s0.z + s0.rz * ua0,
            0,
            1,
            0,
            u0,
            0,
            0.74,
            0.75,
            0.76
          );
          const b = drainAcc.addVertex(
            s0.x + s0.rx * ub0,
            s0.y + hb0,
            s0.z + s0.rz * ub0,
            0,
            1,
            0,
            u0,
            1,
            0.66,
            0.68,
            0.70
          );
          const c = drainAcc.addVertex(
            s1.x + s1.rx * ub1,
            s1.y + hb1,
            s1.z + s1.rz * ub1,
            0,
            1,
            0,
            u1,
            1,
            0.66,
            0.68,
            0.70
          );
          const d = drainAcc.addVertex(
            s1.x + s1.rx * ua1,
            s1.y + ha1,
            s1.z + s1.rz * ua1,
            0,
            1,
            0,
            u1,
            0,
            0.74,
            0.75,
            0.76
          );
          if (side > 0) drainAcc.addQuad(a, b, c, d);
          else drainAcc.addQuad(d, c, b, a);
        };

        addDrainStrip(dIn0, -0.06, dMid0, -0.34, dIn1, -0.06, dMid1, -0.34);
        addDrainStrip(dMid0, -0.34, dOut0, -0.08, dMid1, -0.34, dOut1, -0.08);
      }

      // Dry-stone masonry retaining wall on downhill mountain fill slopes
      if (
        p0.hasRetainingWall &&
        p1.hasRetainingWall &&
        p0.hillSide === p1.hillSide &&
        !s0.bridge &&
        !s1.bridge &&
        !s0.tunnel &&
        !s1.tunnel
      ) {
        retainingWallMeters += segLen;
        const c0 = resolveRoadCrossSection(
          s0.lanes,
          s0.laneWidthM,
          s0.highway,
          path.direction,
          path.isRamp
        );
        const c1 = resolveRoadCrossSection(
          s1.lanes,
          s1.laneWidthM,
          s1.highway,
          path.direction,
          path.isRamp
        );
        const side = -p0.hillSide as -1 | 1; // downhill opposite uphill
        const wInnerU0 = (side < 0 ? c0.leftShoulderOuterU : c0.rightShoulderOuterU) + side * 0.65;
        const wTopU0 = wInnerU0 + side * 0.52;
        const wBotU0 = wTopU0 + side * 0.85;
        const wInnerU1 = (side < 0 ? c1.leftShoulderOuterU : c1.rightShoulderOuterU) + side * 0.65;
        const wTopU1 = wInnerU1 + side * 0.52;
        const wBotU1 = wTopU1 + side * 0.85;

        const drop0 = Math.min(4.6, p0.fillDropM * 0.9);
        const drop1 = Math.min(4.6, p1.fillDropM * 0.9);
        const u0 = s0.sM / 6.0;
        const u1 = s1.sM / 6.0;

        // Top stone coping ledge + battered outer dry-stone masonry face
        const iA = retainingAcc.addVertex(
          s0.x + s0.rx * wInnerU0,
          s0.y + 0.36,
          s0.z + s0.rz * wInnerU0,
          0,
          1,
          0,
          u0,
          1,
          0.88,
          0.85,
          0.8
        );
        const tA = retainingAcc.addVertex(
          s0.x + s0.rx * wTopU0,
          s0.y + 0.36,
          s0.z + s0.rz * wTopU0,
          side * s0.rx,
          0.3,
          side * s0.rz,
          u0,
          0.85,
          0.92,
          0.9,
          0.86
        );
        const bA = retainingAcc.addVertex(
          s0.x + s0.rx * wBotU0,
          s0.y - drop0,
          s0.z + s0.rz * wBotU0,
          side * s0.rx,
          0.2,
          side * s0.rz,
          u0,
          0,
          0.72,
          0.7,
          0.66
        );
        const bB = retainingAcc.addVertex(
          s1.x + s1.rx * wBotU1,
          s1.y - drop1,
          s1.z + s1.rz * wBotU1,
          side * s1.rx,
          0.2,
          side * s1.rz,
          u1,
          0,
          0.72,
          0.7,
          0.66
        );
        const tB = retainingAcc.addVertex(
          s1.x + s1.rx * wTopU1,
          s1.y + 0.36,
          s1.z + s1.rz * wTopU1,
          side * s1.rx,
          0.3,
          side * s1.rz,
          u1,
          0.85,
          0.92,
          0.9,
          0.86
        );
        const iB = retainingAcc.addVertex(
          s1.x + s1.rx * wInnerU1,
          s1.y + 0.36,
          s1.z + s1.rz * wInnerU1,
          0,
          1,
          0,
          u1,
          1,
          0.88,
          0.85,
          0.8
        );
        if (side > 0) {
          retainingAcc.addQuad(iA, tA, tB, iB);
          retainingAcc.addQuad(tA, tB, bB, bA);
        } else {
          retainingAcc.addQuad(iB, tB, tA, iA);
          retainingAcc.addQuad(bA, bB, tB, tA);
        }
      }
    }

    // Emit dedicated mountain overburden ridge cap strictly ABOVE the tunnel concrete arch shell
    // so portals and tunnel roadways remain 100% open and never clipped by ground slopes
    let tunCapPrevRow: number[] | null = null;
    for (let rIdx = 0; rIdx < profiles.length; rIdx++) {
      const s = ringSamples[rIdx];
      const prof = profiles[rIdx];
      const origIdx = ringIndices[rIdx];
      const coverBlend = blends[origIdx]?.tunnelCoverBlend ?? 0;
      if (s.tunnel && prof.tunnelRoofY !== null && coverBlend > 0.01) {
        const c = resolveRoadCrossSection(
          s.lanes,
          s.laneWidthM,
          s.highway,
          path.direction,
          path.isRamp
        );
        const tunCfg = OSM_ROAD_BUILDER_CONFIG.tunnel;
        const capHalf = c.tunnelInnerWallHalfU + 3.8;
        const roofCrown = prof.tunnelRoofY;
        const archShoulderY = s.y + tunCfg.archClearHeightM + tunCfg.shellThicknessM + 0.55;
        const capOffsets = [-capHalf, -capHalf * 0.55, 0, capHalf * 0.55, capHalf];
        const capYs = [archShoulderY, lerp(archShoulderY, roofCrown, 0.72), roofCrown, lerp(archShoulderY, roofCrown, 0.72), archShoulderY];
        const row: number[] = [];
        for (let k = 0; k < capOffsets.length; k++) {
          const u = capOffsets[k];
          const wx = s.x + s.rx * u;
          const wz = s.z + s.rz * u;
          const rgb = computeNaturalTerrainColor(prof.biome, wx, wz, Math.abs(u) + 8, 0.48, false, false);
          row.push(
            terrainAcc.addVertex(
              wx,
              capYs[k],
              wz,
              0,
              1,
              0,
              wx * 0.075,
              wz * 0.075,
              rgb.r,
              rgb.g,
              rgb.b
            )
          );
        }
        if (tunCapPrevRow) {
          for (let col = 0; col < row.length - 1; col++) {
            terrainAcc.addQuad(tunCapPrevRow[col], tunCapPrevRow[col + 1], row[col + 1], row[col]);
          }
        }
        tunCapPrevRow = row;
      } else {
        tunCapPrevRow = null;
      }
    }
  }

  // Water channels under bridges and along foothill valleys
  const waterChannels = detectWaterChannels(paths, route);
  for (const ch of waterChannels) {
    if (ch.points.length < 2) continue;
    let prevL = -1;
    let prevR = -1;
    let accumLen = 0;
    for (let i = 0; i < ch.points.length; i++) {
      const p = ch.points[i];
      const next = ch.points[Math.min(ch.points.length - 1, i + 1)];
      const prev = ch.points[Math.max(0, i - 1)];
      const tx = next.x - prev.x;
      const tz = next.z - prev.z;
      const tLen = Math.hypot(tx, tz) || 1;
      const rx = -tz / tLen;
      const rz = tx / tLen;
      if (i > 0) {
        accumLen += Math.hypot(p.x - ch.points[i - 1].x, p.z - ch.points[i - 1].z);
      }
      const vCoord = accumLen * 0.05;
      const curL = waterAcc.addVertex(
        p.x - rx * p.halfWidthM,
        p.y,
        p.z - rz * p.halfWidthM,
        0,
        1,
        0,
        0,
        vCoord
      );
      const curR = waterAcc.addVertex(
        p.x + rx * p.halfWidthM,
        p.y,
        p.z + rz * p.halfWidthM,
        0,
        1,
        0,
        1,
        vCoord
      );
      if (i > 0) {
        waterAcc.addQuad(prevL, curL, curR, prevR);
      }
      prevL = curL;
      prevR = curR;
    }
  }

  let drawCalls = 0;
  let triangles = 0;

  const addChunk = (
    name: string,
    acc: TerrainChunkAccumulator,
    mat: THREE.Material,
    recomputeNormals: boolean,
    receiveShadow: boolean
  ) => {
    const geo = acc.toBufferGeometry(recomputeNormals);
    if (!geo) return;
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
    drawCalls++;
    triangles += acc.triangleCount;
  };

  addChunk('OSMTerrain_Surface', terrainAcc, terrainMat, true, true);
  addChunk('OSMTerrain_RetainingWalls', retainingAcc, retainingMat, true, true);
  addChunk('OSMTerrain_VDrains', drainAcc, drainMat, true, true);
  addChunk('OSMTerrain_Water', waterAcc, waterMat, false, false);

  return {
    group,
    waterChannels,
    stats: {
      built: true,
      drawCalls,
      triangles,
      corridorLengthM: Number(corridorLengthM.toFixed(1)),
      cutBankMeters: Number(cutBankMeters.toFixed(1)),
      retainingWallMeters: Number(retainingWallMeters.toFixed(1)),
      vDrainMeters: Number(vDrainMeters.toFixed(1)),
      waterSurfaceCount: waterChannels.length,
      bridgeGorgeCount,
      tunnelRidgeCount,
      minElevM: Number((Number.isFinite(minElevM) ? minElevM : route.origin.elevM).toFixed(1)),
      maxElevM: Number((Number.isFinite(maxElevM) ? maxElevM : route.origin.elevM).toFixed(1)),
    },
    dispose: () => {
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
