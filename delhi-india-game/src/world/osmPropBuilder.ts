import * as THREE from 'three';
import { OSM_ROAD_BUILDER_CONFIG } from '../config';
import { HIGHWAY_TRAFFIC_CAMERAS } from '../sim/trafficCameras';
import { MaterialLibrary } from './materials';
import { createTrafficCameraMast } from './models';
import { OsmSampledPath, resolveRoadCrossSection } from './osmRoadBuilder';
import {
  classifyCorridorBiome,
  computeCorridorCrossSectionProfile,
  CorridorTerrainBiome,
  OsmTerrainCrossSectionResult,
} from './osmTerrainBuilder';
import { NormalizedRouteData } from './routeSchema';

export type OsmPropKind =
  | 'kikar'
  | 'broad'
  | 'broad_chd'
  | 'pink_blossom'
  | 'eucalyptus'
  | 'pine'
  | 'deodar'
  | 'shivalik_shrub'
  | 'sandstone_boulder'
  | 'tower'
  | 'dhaba'
  | 'hill_cottage'
  | 'pylon'
  | 'brick_kiln'
  | 'traffic_cam_mast';

export interface OsmPropPlacement {
  kind: OsmPropKind;
  biome: CorridorTerrainBiome;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  absElevM: number;
  widthM?: number;
  depthM?: number;
  heightM?: number;
  tintHex?: number;
  camIndex?: number;
}

export interface OsmPropStats {
  totalProps: number;
  trees: number;
  pines: number;
  deodars: number;
  broadleaf: number;
  kikar: number;
  eucalyptus: number;
  blossomTrees: number;
  shrubs: number;
  boulders: number;
  towers: number;
  dhabas: number;
  cottages: number;
  pylons: number;
  brickKilns: number;
  trafficCams: number;
  pinesBelow800m: number;
  biomesPresent: CorridorTerrainBiome[];
  instancedMeshes: number;
}

export interface OsmPropPlan {
  placements: OsmPropPlacement[];
  stats: OsmPropStats;
}

export interface OsmPropBuildResult {
  group: THREE.Group;
  stats: OsmPropStats;
  placements: OsmPropPlacement[];
  setAtmosphereState: (opts: { nightIllumination?: number }) => void;
  dispose: () => void;
}

export interface OsmPropBuildOptions {
  isSoftwareGl?: boolean;
  seed?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function makeSeededRand(seedInit: number): () => number {
  let seed = Math.max(1, Math.floor(seedInit) % 2147483647);
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function propFootprintRadius(kind: OsmPropKind): number {
  switch (kind) {
    case 'tower':
      return 12.0;
    case 'dhaba':
      return 7.5;
    case 'hill_cottage':
      return 6.0;
    case 'brick_kiln':
      return 9.5;
    case 'pylon':
      return 5.0;
    case 'traffic_cam_mast':
      return 0.6;
    case 'sandstone_boulder':
      return 2.4;
    case 'shivalik_shrub':
      return 1.6;
    default:
      return 3.4;
  }
}

interface SpatialRoadRef {
  x: number;
  z: number;
  halfClearM: number;
}

function buildRoadClearanceRefs(paths: ReadonlyArray<OsmSampledPath>): SpatialRoadRef[] {
  const refs: SpatialRoadRef[] = [];
  for (const path of paths) {
    if (path.samples.length === 0) continue;
    const medExtra =
      !path.isRamp && path.direction !== 'bidirectional'
        ? OSM_ROAD_BUILDER_CONFIG.median.widthM * 0.5
        : 0;
    for (let i = 0; i < path.samples.length; i++) {
      const s = path.samples[i];
      refs.push({
        x: s.x,
        z: s.z,
        halfClearM: s.roadWidthM * 0.5 + medExtra + 2.8,
      });
    }
  }
  return refs;
}

function isNearAnyRoadRef(
  x: number,
  z: number,
  extraRadiusM: number,
  refs: ReadonlyArray<SpatialRoadRef>
): boolean {
  for (let i = 0; i < refs.length; i++) {
    const r = refs[i];
    const minDist = r.halfClearM + extraRadiusM;
    const dx = x - r.x;
    if (Math.abs(dx) > minDist) continue;
    const dz = z - r.z;
    if (Math.abs(dz) > minDist) continue;
    if (dx * dx + dz * dz < minDist * minDist) {
      return true;
    }
  }
  return false;
}

function sampleProfileAtLateralU(
  profile: OsmTerrainCrossSectionResult,
  targetU: number
): { x: number; y: number; z: number; slopeFactor: number } | null {
  const pts = profile.points;
  if (pts.length < 2) return null;
  if (targetU <= pts[0].lateralU || targetU >= pts[pts.length - 1].lateralU) {
    return null;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (targetU >= a.lateralU && targetU <= b.lateralU) {
      const span = Math.max(0.001, b.lateralU - a.lateralU);
      const t = (targetU - a.lateralU) / span;
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
        slopeFactor: a.slopeFactor + (b.slopeFactor - a.slopeFactor) * t,
      };
    }
  }
  return null;
}

function buildCrossedFoliageGeo(
  widthM: number,
  heightM: number,
  tierYOffsets: number[]
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let vBase = 0;
  for (let t = 0; t < tierYOffsets.length; t++) {
    const y0 = tierYOffsets[t];
    const scale = 1 - t * 0.14;
    const hw = widthM * 0.5 * scale;
    const hh = heightM * scale;

    for (const rotDeg of [0, 60, 120]) {
      const rad = (rotDeg * Math.PI) / 180;
      const cx = Math.cos(rad) * hw;
      const cz = Math.sin(rad) * hw;
      const nx = -Math.sin(rad);
      const nz = Math.cos(rad);

      positions.push(
        -cx, y0, -cz,
        cx, y0, cz,
        cx, y0 + hh, cz,
        -cx, y0 + hh, -cz
      );
      for (let k = 0; k < 4; k++) {
        normals.push(nx, 0.25, nz);
      }
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(
        vBase, vBase + 1, vBase + 2,
        vBase, vBase + 2, vBase + 3
      );
      vBase += 4;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Pure deterministic OSM corridor vegetation, architecture, dhaba, boulder & CCTV prop planner.
 * Enforces strict >= 800 m ASL pine/deodar elevation threshold and multi-road clearance.
 */
export function planCorridorProps(
  paths: ReadonlyArray<OsmSampledPath>,
  route: NormalizedRouteData,
  options: OsmPropBuildOptions = {}
): OsmPropPlan {
  const isSoftwareGl = Boolean(options.isSoftwareGl);
  const rand = makeSeededRand(options.seed ?? 60421);
  const placements: OsmPropPlacement[] = [];
  const roadRefs = buildRoadClearanceRefs(paths);
  const maxProps = isSoftwareGl ? 2400 : 5800;

  const tryAdd = (
    kind: OsmPropKind,
    biome: CorridorTerrainBiome,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    absElevM: number,
    extra?: Partial<OsmPropPlacement>
  ): boolean => {
    if (placements.length >= maxProps) return false;
    // Hard elevation invariant: zero pines or deodars below 800 m ASL
    if ((kind === 'pine' || kind === 'deodar') && absElevM < 800) {
      return false;
    }
    const clearRadius = propFootprintRadius(kind);
    if (kind !== 'traffic_cam_mast' && isNearAnyRoadRef(x, z, clearRadius, roadRefs)) {
      return false;
    }
    // Prevent overlapping footprints while giving buildings clear roadside pull-offs
    const selfPad =
      kind === 'tower'
        ? 16
        : kind === 'dhaba' || kind === 'brick_kiln'
          ? 10
          : kind === 'hill_cottage'
            ? 8
            : 2.2;
    for (let i = placements.length - 1; i >= Math.max(0, placements.length - 56); i--) {
      const p = placements[i];
      const otherPad =
        p.kind === 'tower'
          ? 14
          : p.kind === 'dhaba' || p.kind === 'brick_kiln'
            ? 8.5
            : p.kind === 'hill_cottage'
              ? 6.5
              : 2.0;
      const minSep = selfPad + otherPad;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < minSep * minSep) {
        return false;
      }
    }

    placements.push({
      kind,
      biome,
      x,
      y,
      z,
      yaw,
      scale,
      absElevM,
      ...extra,
    });
    return true;
  };

  // 1. Place NHAI Traffic Surveillance CCTV Masts matching computeOsmTrafficCameraPose positions
  const primaryPath = paths.find((p) => !p.isRamp && p.samples.length >= 4) ?? paths[0];
  if (primaryPath && primaryPath.samples.length >= 4) {
    const fracs = [0.08, 0.25, 0.42, 0.58, 0.74, 0.90];
    for (let camIdx = 0; camIdx < fracs.length; camIdx++) {
      const spec = HIGHWAY_TRAFFIC_CAMERAS[camIdx % HIGHWAY_TRAFFIC_CAMERAS.length];
      let sampleIdx = clamp(
        Math.floor(fracs[camIdx] * (primaryPath.samples.length - 1)),
        1,
        primaryPath.samples.length - 2
      );
      if (primaryPath.samples[sampleIdx].tunnel) {
        const outsideIdx = primaryPath.samples.findIndex(
          (s, idx) => !s.tunnel && Math.abs(idx - sampleIdx) <= 25
        );
        if (outsideIdx < 0) continue;
        sampleIdx = outsideIdx;
      }
      const s = primaryPath.samples[sampleIdx];
      if (s.bridge) continue;
      const sideOffset = s.roadWidthM * 0.5 + 2.2;
      const mx = s.x + s.rx * spec.sideSign * sideOffset;
      const mz = s.z + s.rz * spec.sideSign * sideOffset;
      const absElevM = route.origin.elevM + s.y;
      const biome = classifyCorridorBiome(absElevM, mx, mz);
      const yaw = Math.atan2(-s.tx, -s.tz) + (spec.sideSign > 0 ? 0 : Math.PI);
      placements.push({
        kind: 'traffic_cam_mast',
        biome,
        x: mx,
        y: s.y,
        z: mz,
        yaw,
        scale: 1,
        absElevM,
        camIndex: camIdx,
      });
    }
  }

  // 2. Walk main carriageways & secondary roads to place biome-authentic flora, rocks & roadside buildings
  const stationStrideM = isSoftwareGl ? 24 : 15;
  const ncrGlassTints = [0xdbeafe, 0xe0f2fe, 0xcbd5e1, 0xbfdbfe, 0xe2e8f0];

  for (const path of paths) {
    if (path.isRamp || path.samples.length < 2) continue;

    let nextStationS = 8;
    let towerCooldownM = 0;
    let dhabaCooldownM = 20;
    let cottageCooldownM = 12;
    let pylonCooldownM = 35;
    let kilnCooldownM = 90;

    for (let idx = 0; idx < path.samples.length; idx++) {
      if (placements.length >= maxProps) break;
      const s = path.samples[idx];
      if (s.sM < nextStationS) continue;
      const stepAdv = stationStrideM * (0.85 + rand() * 0.35);
      nextStationS = s.sM + stepAdv;
      towerCooldownM -= stepAdv;
      dhabaCooldownM -= stepAdv;
      cottageCooldownM -= stepAdv;
      pylonCooldownM -= stepAdv;
      kilnCooldownM -= stepAdv;

      if (s.tunnel || s.bridge) continue;

      const nextS = path.samples[Math.min(path.samples.length - 1, idx + 1)];
      const prevS = path.samples[Math.max(0, idx - 1)];
      const cross = resolveRoadCrossSection(
        s.lanes,
        s.laneWidthM,
        s.highway,
        path.direction,
        path.isRamp
      );
      const medW = cross.hasSideMedianEdge ? OSM_ROAD_BUILDER_CONFIG.median.widthM : 0;
      const edgeLeftU = cross.leftShoulderOuterU - OSM_ROAD_BUILDER_CONFIG.curbWidthM - 2.5;
      const edgeRightU = cross.rightShoulderOuterU + medW + OSM_ROAD_BUILDER_CONFIG.curbWidthM + 2.5;

      const profile = computeCorridorCrossSectionProfile({
        x: s.x,
        y: s.y,
        z: s.z,
        rx: s.rx,
        rz: s.rz,
        farRx: (prevS.rx + nextS.rx) * 0.5,
        farRz: (prevS.rz + nextS.rz) * 0.5,
        sM: s.sM,
        lanes: s.lanes,
        laneWidthM: s.laneWidthM,
        highway: s.highway,
        direction: path.direction,
        isRamp: path.isRamp,
        bridge: s.bridge,
        tunnel: s.tunnel,
        bridgeBlend: 0,
        tunnelCoverBlend: 0,
        originElevM: route.origin.elevM,
      });

      const roadYaw = Math.atan2(s.tx, s.tz);
      const absElevM = profile.absElevM;
      const biome = profile.biome;

      // 3. Urban NCR Glass Corporate Towers (Gurugram / Expressways in Haryana Plains)
      const isUrbanOrExpressway =
        s.highway === 'motorway' ||
        s.highway === 'trunk' ||
        s.highway === 'primary';
      if (
        biome === 'haryana_plains' &&
        isUrbanOrExpressway &&
        towerCooldownM <= 0 &&
        s.sM < 6500
      ) {
        const side: -1 | 1 = rand() < 0.5 ? -1 : 1;
        const tDist = 22 + rand() * 34;
        const tu = side < 0 ? edgeLeftU - tDist : edgeRightU + tDist;
        const tPt = sampleProfileAtLateralU(profile, tu);
        if (tPt && tPt.slopeFactor < 0.35) {
          const w = 15 + rand() * 13;
          const d = 15 + rand() * 13;
          const h = 34 + rand() * 54;
          const tint = ncrGlassTints[Math.floor(rand() * ncrGlassTints.length)];
          if (
            tryAdd(
              'tower',
              biome,
              tPt.x,
              tPt.y - 0.1,
              tPt.z,
              roadYaw + (rand() - 0.5) * 0.25,
              1,
              route.origin.elevM + tPt.y,
              { widthM: w, depthM: d, heightM: h, tintHex: tint }
            )
          ) {
            towerCooldownM = isSoftwareGl ? 62 : 42;
          }
        }
      }

      // 4. High-voltage transmission pylons & Haryana brick kilns on open plains
      if (biome === 'haryana_plains' && pylonCooldownM <= 0) {
        const pu = edgeRightU + 38 + rand() * 24;
        const pPt = sampleProfileAtLateralU(profile, pu);
        if (pPt && pPt.slopeFactor < 0.35) {
          if (
            tryAdd(
              'pylon',
              biome,
              pPt.x,
              pPt.y - 0.1,
              pPt.z,
              roadYaw,
              1,
              route.origin.elevM + pPt.y
            )
          ) {
            pylonCooldownM = 120;
          }
        }
      }
      if (biome === 'haryana_plains' && kilnCooldownM <= 0 && s.sM > 900) {
        const ku = edgeLeftU - (52 + rand() * 32);
        const kPt = sampleProfileAtLateralU(profile, ku);
        if (kPt && kPt.slopeFactor < 0.25) {
          if (
            tryAdd(
              'brick_kiln',
              biome,
              kPt.x,
              kPt.y - 0.15,
              kPt.z,
              rand() * Math.PI,
              1,
              route.origin.elevM + kPt.y
            )
          ) {
            kilnCooldownM = 280;
          }
        }
      }

      // 5. Roadside North-Indian Highway Dhabas (plains & Shivalik foothills)
      if (
        (biome === 'haryana_plains' ||
          biome === 'chandigarh_terrace' ||
          biome === 'shivalik_foothills') &&
        dhabaCooldownM <= 0
      ) {
        const side: -1 | 1 = rand() < 0.5 ? -1 : 1;
        const dDist = 12.5 + rand() * 7.5;
        const du = side < 0 ? edgeLeftU - dDist : edgeRightU + dDist;
        const dPt = sampleProfileAtLateralU(profile, du);
        if (dPt && dPt.slopeFactor < 0.48) {
          if (
            tryAdd(
              'dhaba',
              biome,
              dPt.x,
              dPt.y - 0.08,
              dPt.z,
              roadYaw + (side < 0 ? -Math.PI * 0.5 : Math.PI * 0.5),
              1,
              route.origin.elevM + dPt.y
            )
          ) {
            dhabaCooldownM = 145;
          }
        }
      }

      // 6. Himachal / Shivalik hillside cottages (foothills & Kasauli ridge)
      if (
        (biome === 'shivalik_foothills' || biome === 'kasauli_pine_ridge') &&
        cottageCooldownM <= 0
      ) {
        const side: -1 | 1 = profile.hillSide < 0 ? -1 : 1;
        const cDist = 14 + rand() * 18;
        const cu = side < 0 ? edgeLeftU - cDist : edgeRightU + cDist;
        const cPt = sampleProfileAtLateralU(profile, cu);
        if (cPt && cPt.slopeFactor < 0.65) {
          if (
            tryAdd(
              'hill_cottage',
              biome,
              cPt.x,
              cPt.y - 0.15,
              cPt.z,
              roadYaw + (rand() - 0.5) * 0.4,
              0.9 + rand() * 0.35,
              route.origin.elevM + cPt.y
            )
          ) {
            cottageCooldownM = 85;
          }
        }
      }

      // Biome tree & shrub clusters on left & right verges (planted cleanly around buildings)
      const sides: Array<-1 | 1> = [-1, 1];
      for (const side of sides) {
        const treeCount =
          biome === 'kasauli_pine_ridge'
            ? isSoftwareGl
              ? 2
              : 3
            : biome === 'shivalik_foothills'
              ? isSoftwareGl
                ? 2
                : 3
              : isSoftwareGl
                ? 1
                : 2;

        for (let k = 0; k < treeCount; k++) {
          const latDist = 4.2 + k * (7 + rand() * 8) + rand() * 5.5;
          const u = side < 0 ? edgeLeftU - latDist : edgeRightU + latDist;
          const pt = sampleProfileAtLateralU(profile, u);
          if (!pt) continue;
          const localAbsElev = route.origin.elevM + pt.y;
          const localBiome = classifyCorridorBiome(localAbsElev, pt.x, pt.z);

          // Skip extremely vertical rock cliffs for large trees, place boulders/shrubs instead
          if (pt.slopeFactor > 0.85 && localBiome !== 'kasauli_pine_ridge') {
            if (rand() < 0.45) {
              tryAdd(
                'sandstone_boulder',
                localBiome,
                pt.x,
                pt.y - 0.15,
                pt.z,
                rand() * Math.PI * 2,
                0.8 + rand() * 1.15,
                localAbsElev
              );
            }
            continue;
          }

          let treeKind: OsmPropKind = 'broad';
          if (localBiome === 'haryana_plains') {
            const roll = rand();
            treeKind = roll < 0.42 ? 'kikar' : roll < 0.72 ? 'eucalyptus' : 'broad';
          } else if (localBiome === 'chandigarh_terrace') {
            treeKind = rand() < 0.24 ? 'pink_blossom' : 'broad_chd';
          } else if (localBiome === 'shivalik_foothills') {
            if (rand() < 0.36) {
              treeKind = 'shivalik_shrub';
            } else {
              treeKind = 'broad';
            }
          } else {
            // >= 800 m Kasauli Pine Ridge: Chir Pine + Himalayan Deodar Cedar + alpine understory
            const roll = rand();
            if (roll < 0.56) treeKind = 'pine';
            else if (roll < 0.84) treeKind = 'deodar';
            else treeKind = 'shivalik_shrub';
          }

          const scale =
            treeKind === 'eucalyptus'
              ? 0.9 + rand() * 0.45
              : treeKind === 'pine' || treeKind === 'deodar'
                ? 0.82 + rand() * 0.55
                : treeKind === 'shivalik_shrub'
                  ? 0.75 + rand() * 0.65
                  : 0.78 + rand() * 0.48;

          tryAdd(
            treeKind,
            localBiome,
            pt.x,
            pt.y - 0.12,
            pt.z,
            rand() * Math.PI * 2,
            scale,
            localAbsElev
          );
        }

        // Rocky Shivalik / Kasauli cut-slope sandstone boulders
        if (
          (biome === 'shivalik_foothills' || biome === 'kasauli_pine_ridge') &&
          rand() < 0.52
        ) {
          const bDist = 2.6 + rand() * 11;
          const bu = side < 0 ? edgeLeftU - bDist : edgeRightU + bDist;
          const bPt = sampleProfileAtLateralU(profile, bu);
          if (bPt) {
            tryAdd(
              'sandstone_boulder',
              biome,
              bPt.x,
              bPt.y - 0.18,
              bPt.z,
              rand() * Math.PI * 2,
              0.7 + rand() * 1.4,
              route.origin.elevM + bPt.y
            );
          }
        }
      }

      void absElevM;
    }
  }

  let pines = 0;
  let deodars = 0;
  let broadleaf = 0;
  let kikar = 0;
  let eucalyptus = 0;
  let blossomTrees = 0;
  let shrubs = 0;
  let boulders = 0;
  let towers = 0;
  let dhabas = 0;
  let cottages = 0;
  let pylons = 0;
  let brickKilns = 0;
  let trafficCams = 0;
  let pinesBelow800m = 0;
  const biomeSet = new Set<CorridorTerrainBiome>();

  for (const p of placements) {
    biomeSet.add(p.biome);
    switch (p.kind) {
      case 'pine':
        pines++;
        if (p.absElevM < 800) pinesBelow800m++;
        break;
      case 'deodar':
        deodars++;
        if (p.absElevM < 800) pinesBelow800m++;
        break;
      case 'broad':
      case 'broad_chd':
        broadleaf++;
        break;
      case 'kikar':
        kikar++;
        break;
      case 'eucalyptus':
        eucalyptus++;
        break;
      case 'pink_blossom':
        blossomTrees++;
        break;
      case 'shivalik_shrub':
        shrubs++;
        break;
      case 'sandstone_boulder':
        boulders++;
        break;
      case 'tower':
        towers++;
        break;
      case 'dhaba':
        dhabas++;
        break;
      case 'hill_cottage':
        cottages++;
        break;
      case 'pylon':
        pylons++;
        break;
      case 'brick_kiln':
        brickKilns++;
        break;
      case 'traffic_cam_mast':
        trafficCams++;
        break;
    }
  }

  const trees = pines + deodars + broadleaf + kikar + eucalyptus + blossomTrees;
  return {
    placements,
    stats: {
      totalProps: placements.length,
      trees,
      pines,
      deodars,
      broadleaf,
      kikar,
      eucalyptus,
      blossomTrees,
      shrubs,
      boulders,
      towers,
      dhabas,
      cottages,
      pylons,
      brickKilns,
      trafficCams,
      pinesBelow800m,
      biomesPresent: Array.from(biomeSet),
      instancedMeshes: 0,
    },
  };
}

/**
 * Instantiates instanced Three.js biome vegetation, tiered glass towers,
 * highway dhabas, hill cottages, pylons, boulders & NHAI traffic surveillance masts
 * from a loaded OSM corridor route.
 */
export function buildPropsFromRouteData(
  route: NormalizedRouteData,
  paths: ReadonlyArray<OsmSampledPath>,
  mats: MaterialLibrary,
  options: OsmPropBuildOptions = {}
): OsmPropBuildResult {
  const group = new THREE.Group();
  group.name = 'OsmCorridorProps';

  const plan = planCorridorProps(paths, route, options);
  const placements = plan.placements;

  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];

  const registerGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geosToDispose.push(g);
    return g;
  };

  // Shared procedural geometries for instanced placement
  const trunkGeo = registerGeo(new THREE.CylinderGeometry(0.18, 0.34, 6.0, 7));
  trunkGeo.translate(0, 3.0, 0);

  const eucaTrunkGeo = registerGeo(new THREE.CylinderGeometry(0.14, 0.24, 11.5, 7));
  eucaTrunkGeo.translate(0, 5.75, 0);

  const pineCanopyGeo = registerGeo(buildCrossedFoliageGeo(9.2, 5.2, [4.2, 6.8, 9.2]));
  const deodarCanopyGeo = registerGeo(
    buildCrossedFoliageGeo(8.8, 4.4, [3.0, 5.6, 8.0, 10.2])
  );
  const kikarCanopyGeo = registerGeo(buildCrossedFoliageGeo(8.2, 3.8, [3.8, 5.2]));
  const broadCanopyGeo = registerGeo(buildCrossedFoliageGeo(7.8, 5.2, [3.8, 5.8]));
  const eucaCanopyGeo = registerGeo(buildCrossedFoliageGeo(5.0, 6.6, [6.4, 9.2, 11.6]));
  const shrubGeo = registerGeo(buildCrossedFoliageGeo(3.4, 2.3, [0.0]));
  const boulderGeo = registerGeo(new THREE.DodecahedronGeometry(1.55, 1));
  const boxGeo = registerGeo(new THREE.BoxGeometry(1, 1, 1));
  const kilnChimneyGeo = registerGeo(new THREE.CylinderGeometry(1.25, 2.55, 21, 12));
  kilnChimneyGeo.translate(0, 10.5, 0);
  const kilnBaseGeo = registerGeo(new THREE.CylinderGeometry(7.2, 8.4, 3.2, 14));
  kilnBaseGeo.translate(0, 1.6, 0);
  const dhabaRoofGeo = registerGeo(new THREE.ConeGeometry(8.2, 2.8, 4));
  dhabaRoofGeo.rotateY(Math.PI * 0.25);

  const dhabaGlowMat = mats.dhabaGlow.clone();
  matsToDispose.push(dhabaGlowMat);

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  const pineTrunkMatrices: THREE.Matrix4[] = [];
  const chdTrunkMatrices: THREE.Matrix4[] = [];
  const eucaTrunkMatrices: THREE.Matrix4[] = [];

  const pineCanopyMatrices: THREE.Matrix4[] = [];
  const deodarCanopyMatrices: THREE.Matrix4[] = [];
  const kikarCanopyMatrices: THREE.Matrix4[] = [];
  const broadCanopyMatrices: THREE.Matrix4[] = [];
  const blossomCanopyMatrices: THREE.Matrix4[] = [];
  const eucaCanopyMatrices: THREE.Matrix4[] = [];
  const shrubMatrices: THREE.Matrix4[] = [];
  const boulderMatrices: THREE.Matrix4[] = [];

  const towerShaftMatrices: Array<{ matrix: THREE.Matrix4; color: number }> = [];
  const towerConcreteMatrices: THREE.Matrix4[] = [];
  const towerSteelMatrices: THREE.Matrix4[] = [];

  const dhabaWallMatrices: THREE.Matrix4[] = [];
  const dhabaTimberMatrices: THREE.Matrix4[] = [];
  const dhabaRoofMatrices: THREE.Matrix4[] = [];
  const dhabaGlowMatrices: THREE.Matrix4[] = [];

  const cottageWallMatrices: THREE.Matrix4[] = [];
  const cottageStoneMatrices: THREE.Matrix4[] = [];
  const cottageRoofMatrices: THREE.Matrix4[] = [];

  const pylonSteelMatrices: THREE.Matrix4[] = [];
  const kilnBodyMatrices: THREE.Matrix4[] = [];

  for (const p of placements) {
    if (p.kind === 'traffic_cam_mast') {
      const mast = createTrafficCameraMast(mats);
      mast.position.set(p.x, p.y, p.z);
      mast.rotation.y = p.yaw;
      group.add(mast);
      continue;
    }

    if (p.kind === 'pine') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale * 1.45, p.scale);
      dummy.updateMatrix();
      pineTrunkMatrices.push(dummy.matrix.clone());

      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      pineCanopyMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'deodar') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale * 1.05, p.scale * 1.55, p.scale * 1.05);
      dummy.updateMatrix();
      pineTrunkMatrices.push(dummy.matrix.clone());

      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      deodarCanopyMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'kikar') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale * 0.9, p.scale * 0.78, p.scale * 0.9);
      dummy.updateMatrix();
      pineTrunkMatrices.push(dummy.matrix.clone());

      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      kikarCanopyMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'broad' || p.kind === 'broad_chd') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale * 0.92, p.scale);
      dummy.updateMatrix();
      if (p.kind === 'broad_chd') chdTrunkMatrices.push(dummy.matrix.clone());
      else pineTrunkMatrices.push(dummy.matrix.clone());

      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      broadCanopyMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'pink_blossom') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale * 0.95, p.scale * 0.9, p.scale * 0.95);
      dummy.updateMatrix();
      chdTrunkMatrices.push(dummy.matrix.clone());

      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      blossomCanopyMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'eucalyptus') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      eucaTrunkMatrices.push(dummy.matrix.clone());
      eucaCanopyMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'shivalik_shrub') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.scale, p.scale, p.scale);
      dummy.updateMatrix();
      shrubMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'sandstone_boulder') {
      dummy.position.set(p.x, p.y + p.scale * 0.55, p.z);
      dummy.rotation.set(p.yaw * 0.4, p.yaw, p.yaw * 0.25);
      dummy.scale.set(p.scale * 1.25, p.scale * 0.78, p.scale * 1.05);
      dummy.updateMatrix();
      boulderMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'tower') {
      const bw = p.widthM ?? 18;
      const bd = p.depthM ?? 18;
      const bh = p.heightM ?? 48;
      const cosR = Math.cos(p.yaw);
      const sinR = Math.sin(p.yaw);

      // Tier 1: Podium base
      const podH = Math.min(8.5, bh * 0.24);
      dummy.position.set(p.x, p.y + podH * 0.5, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(bw * 1.18, podH, bd * 1.18);
      dummy.updateMatrix();
      towerConcreteMatrices.push(dummy.matrix.clone());

      // Tier 2: Reflective curtain-wall glass shaft
      dummy.position.set(p.x, p.y + bh * 0.5, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(bw, bh, bd);
      dummy.updateMatrix();
      towerShaftMatrices.push({
        matrix: dummy.matrix.clone(),
        color: p.tintHex ?? 0xdbeafe,
      });

      // Tier 3: Penthouse setback + vertical brushed-steel corner mullions + spire
      const crownH = 3.2;
      dummy.position.set(p.x, p.y + bh + crownH * 0.5, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(bw * 0.64, crownH, bd * 0.64);
      dummy.updateMatrix();
      towerConcreteMatrices.push(dummy.matrix.clone());

      for (const [lx, lz] of [
        [-bw * 0.5, -bd * 0.5],
        [bw * 0.5, -bd * 0.5],
        [-bw * 0.5, bd * 0.5],
        [bw * 0.5, bd * 0.5],
        [0, -bd * 0.506],
        [0, bd * 0.506],
      ] as const) {
        dummy.position.set(
          p.x + lx * cosR + lz * sinR,
          p.y + bh * 0.5,
          p.z - lx * sinR + lz * cosR
        );
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(0.45, bh + 0.15, 0.45);
        dummy.updateMatrix();
        towerSteelMatrices.push(dummy.matrix.clone());
      }
      const spireH = 7.5;
      dummy.position.set(p.x, p.y + bh + crownH + spireH * 0.5, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(0.32, spireH, 0.32);
      dummy.updateMatrix();
      towerSteelMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'dhaba') {
      const cosR = Math.cos(p.yaw);
      const sinR = Math.sin(p.yaw);
      // Stone foundation plinth
      dummy.position.set(p.x, p.y + 0.3, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(11.6, 0.6, 7.6);
      dummy.updateMatrix();
      dhabaWallMatrices.push(dummy.matrix.clone());

      // Main hall + terracotta roof + warm timber verandah posts
      dummy.position.set(p.x, p.y + 2.1, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(9.8, 3.0, 5.8);
      dummy.updateMatrix();
      dhabaTimberMatrices.push(dummy.matrix.clone());

      dummy.position.set(p.x, p.y + 4.9, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1.12, 1.0, 0.85);
      dummy.updateMatrix();
      dhabaRoofMatrices.push(dummy.matrix.clone());

      // Roadside glowing DHABA neon fascia beam
      dummy.position.set(p.x + sinR * 3.1, p.y + 3.55, p.z + cosR * 3.1);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(7.4, 0.65, 0.28);
      dummy.updateMatrix();
      dhabaGlowMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'hill_cottage') {
      const s = p.scale;
      dummy.position.set(p.x, p.y + 0.9 * s, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(8.2 * s, 1.8 * s, 6.8 * s);
      dummy.updateMatrix();
      cottageStoneMatrices.push(dummy.matrix.clone());

      dummy.position.set(p.x, p.y + 3.1 * s, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(7.6 * s, 2.8 * s, 6.2 * s);
      dummy.updateMatrix();
      cottageWallMatrices.push(dummy.matrix.clone());

      dummy.position.set(p.x, p.y + 5.7 * s, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(0.9 * s, 0.95 * s, 0.82 * s);
      dummy.updateMatrix();
      cottageRoofMatrices.push(dummy.matrix.clone());
    } else if (p.kind === 'pylon') {
      const cosR = Math.cos(p.yaw);
      const sinR = Math.sin(p.yaw);
      // Central lattice mast + 3 horizontal cross-arms
      dummy.position.set(p.x, p.y + 13.5, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(2.2, 27, 2.2);
      dummy.updateMatrix();
      pylonSteelMatrices.push(dummy.matrix.clone());

      for (const armY of [16.5, 21.0, 25.0]) {
        dummy.position.set(p.x, p.y + armY, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(10.5 - (armY - 16) * 0.25, 0.45, 0.6);
        dummy.updateMatrix();
        pylonSteelMatrices.push(dummy.matrix.clone());
      }
      void cosR;
      void sinR;
    } else if (p.kind === 'brick_kiln') {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      kilnBodyMatrices.push(dummy.matrix.clone());
    }
  }

  let instancedMeshes = 0;
  const addInst = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[]
  ): void => {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    instancedMeshes++;
  };

  const addTintedInst = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    palette: readonly number[]
  ): void => {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
      tmpColor.setHex(palette[i % palette.length]);
      inst.setColorAt(i, tmpColor);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    instancedMeshes++;
  };

  addInst(trunkGeo, mats.pineTrunkMat, pineTrunkMatrices);
  addInst(trunkGeo, mats.chdWhitewashedTrunkMat, chdTrunkMatrices);
  addInst(eucaTrunkGeo, mats.eucalyptusTrunkMat, eucaTrunkMatrices);

  addTintedInst(pineCanopyGeo, mats.pineFoliageMat, pineCanopyMatrices, [
    0xd4e4d0, 0xb8ccb2, 0x99b394, 0xc3d5be, 0x8ea987,
  ]);
  addTintedInst(deodarCanopyGeo, mats.deodarFoliageMat, deodarCanopyMatrices, [
    0xc9ddd0, 0xa8c3b2, 0x8dad99, 0xd8eadf,
  ]);
  addInst(kikarCanopyGeo, mats.kikarFoliageMat, kikarCanopyMatrices);
  addInst(broadCanopyGeo, mats.broadleafFoliageMat, broadCanopyMatrices);
  addInst(broadCanopyGeo, mats.pinkBlossomFoliageMat, blossomCanopyMatrices);
  addInst(eucaCanopyGeo, mats.eucalyptusFoliageMat, eucaCanopyMatrices);
  addInst(shrubGeo, mats.shivalikShrubMat, shrubMatrices);
  addInst(boulderGeo, mats.stoneWall, boulderMatrices);

  if (towerShaftMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(
      boxGeo,
      mats.buildingGlassMat,
      towerShaftMatrices.length
    );
    for (let i = 0; i < towerShaftMatrices.length; i++) {
      inst.setMatrixAt(i, towerShaftMatrices[i].matrix);
      tmpColor.setHex(towerShaftMatrices[i].color);
      inst.setColorAt(i, tmpColor);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    instancedMeshes++;
  }
  addInst(boxGeo, mats.concreteViaduct, towerConcreteMatrices);
  addInst(boxGeo, mats.brushedSteel, towerSteelMatrices);

  addInst(boxGeo, mats.stoneWall, dhabaWallMatrices);
  addInst(boxGeo, mats.warmTimber, dhabaTimberMatrices);
  addInst(dhabaRoofGeo, mats.terracottaRoof, dhabaRoofMatrices);
  addInst(boxGeo, dhabaGlowMat, dhabaGlowMatrices);

  addInst(boxGeo, mats.stoneWall, cottageStoneMatrices);
  addInst(boxGeo, mats.whiteFacade, cottageWallMatrices);
  addInst(dhabaRoofGeo, mats.terracottaRoof, cottageRoofMatrices);

  addInst(boxGeo, mats.brushedSteel, pylonSteelMatrices);
  addInst(kilnChimneyGeo, mats.terracottaRoof, kilnBodyMatrices);
  addInst(kilnBaseGeo, mats.chdBrickWallMat, kilnBodyMatrices);

  const stats: OsmPropStats = {
    ...plan.stats,
    instancedMeshes,
  };

  const setAtmosphereState = (opts: { nightIllumination?: number }): void => {
    const night = clamp(opts.nightIllumination ?? 0, 0, 1);
    dhabaGlowMat.emissiveIntensity = 0.65 + night * 1.45;
  };

  return {
    group,
    stats,
    placements,
    setAtmosphereState,
    dispose: () => {
      for (const g of geosToDispose) g.dispose();
      for (const m of matsToDispose) m.dispose();
    },
  };
}
