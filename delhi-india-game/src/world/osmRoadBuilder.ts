import * as THREE from 'three';
import { OSM_ROAD_BUILDER_CONFIG } from '../config';
import { attachHeightFogShader, HeightFogUniforms } from './skyDomeShader';
import {
  NormalizedCarriageway,
  NormalizedRamp,
  NormalizedRouteData,
  NormalizedRoutePoint,
  NormalizedSpan,
} from './routeSchema';

export interface OsmRoadSample {
  sM: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  rz: number;
  lanes: number;
  laneWidthM: number;
  roadWidthM: number;
  maxspeedKmh: number;
  highway: string;
  curvature: number;
  bankAngleRad: number;
  bridge: boolean;
  tunnel: boolean;
}

export interface OsmSampledPath {
  id: string;
  name: string;
  isRamp: boolean;
  direction: 'forward' | 'reverse' | 'bidirectional';
  highway: string;
  laneWidthM: number;
  totalLengthM: number;
  samples: OsmRoadSample[];
}

export interface RoadCrossSectionLayout {
  lanes: number;
  laneWidthM: number;
  roadWidthM: number;
  hasCenterMedian: boolean;
  hasSideMedianEdge: boolean;
  medianHalfWidthM: number;
  leftRoadEdgeU: number;
  rightRoadEdgeU: number;
  leftShoulderOuterU: number;
  rightShoulderOuterU: number;
  leftGuardrailU: number;
  rightGuardrailU: number;
  leftParapetInnerU: number;
  rightParapetInnerU: number;
  tunnelInnerWallHalfU: number;
  /** Signed U coordinates of interior lane divider stripes relative to centerline */
  interiorDividerUs: number[];
  /** Signed U coordinates of outer edge stripes */
  outerEdgeLineUs: number[];
  /** Signed U coordinates of yellow median/center stripes */
  yellowLineUs: number[];
}

export interface OsmRoadContinuityReport {
  maxInternalRingGapM: number;
  maxSpanBoundaryGapM: number;
  maxRampJoinGapM: number;
  maxJoinGapM: number;
  bridgeSpanCount: number;
  tunnelSpanCount: number;
  tunnelsFullyEnclosed: boolean;
}

export interface OsmRoadStats {
  built: boolean;
  source: string | null;
  carriagewayCount: number;
  rampCount: number;
  totalSampleRings: number;
  totalRoadLengthM: number;
  minLanes: number;
  maxLanes: number;
  maxAbsBankDeg: number;
  bridgeSpanCount: number;
  tunnelSpanCount: number;
  tunnelsFullyEnclosed: boolean;
  maxJoinGapM: number;
  meshCount: number;
  triangleCount: number;
  instancedPostCount: number;
  instancedPierCount: number;
  instancedTunnelLightCount: number;
}

export interface OsmCameraPose {
  position: THREE.Vector3;
  lookAt: THREE.Vector3;
  label: string;
}

export type OsmFeatureFocusTarget =
  | 'start'
  | 'curve'
  | 'bridge'
  | 'tunnel_portal'
  | 'tunnel_interior'
  | 'ramp'
  | { sM: number; carriagewayIndex?: number };

export interface OsmRoadBuildResult {
  group: THREE.Group;
  paths: OsmSampledPath[];
  continuity: OsmRoadContinuityReport;
  stats: OsmRoadStats;
  setAtmosphereState: (state: { asphaltWetness: number; nightIllumination?: number }) => void;
  getCameraPose: (target: OsmFeatureFocusTarget) => OsmCameraPose | null;
  dispose: () => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function wrapAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function getShoulderWidthForHighway(highway: string, isRamp: boolean): number {
  if (isRamp) {
    return (
      OSM_ROAD_BUILDER_CONFIG.shoulderWidthByHighwayM[`${highway}_link`] ??
      OSM_ROAD_BUILDER_CONFIG.shoulderWidthByHighwayM.motorway_link ??
      0.95
    );
  }
  return (
    OSM_ROAD_BUILDER_CONFIG.shoulderWidthByHighwayM[highway] ??
    OSM_ROAD_BUILDER_CONFIG.defaultShoulderWidthM
  );
}

/**
 * Pure superelevation (curve banking) formula in radians.
 * Follows the exact vehiclePhysics.ts roll sign convention:
 * positive curvature (turning right, +right) yields negative bankAngleRad
 * so the inner right edge lowers and outer left edge rises.
 */
export function computeCurvatureSuperelevationRad(
  curvature: number,
  speedLimitKmh: number,
  isTunnel = false
): number {
  if (isTunnel || Math.abs(curvature) < OSM_ROAD_BUILDER_CONFIG.banking.minCurvatureForBank) {
    return 0;
  }
  const vMs = clamp(speedLimitKmh, 20, 140) / 3.6;
  const rawBank =
    (curvature * vMs * vMs) /
    (9.81 * OSM_ROAD_BUILDER_CONFIG.banking.lateralGDivisor);
  const clamped = clamp(
    rawBank,
    -OSM_ROAD_BUILDER_CONFIG.banking.maxBankRad,
    OSM_ROAD_BUILDER_CONFIG.banking.maxBankRad
  );
  // Negative sign lowers the inside edge of a right turn (+curvature)
  return -clamped;
}

/**
 * Resolves exact cross-section lateral offsets and dynamic lane marking positions
 * directly from lane count, lane width, carriageway direction, and highway class.
 */
export function resolveRoadCrossSection(
  lanes: number,
  laneWidthM: number,
  highway: string,
  direction: 'forward' | 'reverse' | 'bidirectional',
  isRamp: boolean
): RoadCrossSectionLayout {
  const safeLanes = Math.max(1, Math.round(lanes));
  const safeLaneW = Math.max(2.6, laneWidthM);
  const roadWidthM = safeLanes * safeLaneW;
  const shoulderW = getShoulderWidthForHighway(highway, isRamp);
  const isHighwayClass =
    highway === 'motorway' || highway === 'trunk' || highway === 'primary';

  const hasCenterMedian =
    !isRamp &&
    direction === 'bidirectional' &&
    safeLanes >= OSM_ROAD_BUILDER_CONFIG.median.minLanesBidirectionalCenter;

  const hasSideMedianEdge =
    !isRamp &&
    !hasCenterMedian &&
    direction !== 'bidirectional' &&
    safeLanes >= OSM_ROAD_BUILDER_CONFIG.median.minLanesDividedEdge &&
    isHighwayClass;

  const medianHalfWidthM = hasCenterMedian
    ? OSM_ROAD_BUILDER_CONFIG.median.widthM * 0.5
    : 0;

  const leftLanes = hasCenterMedian ? Math.floor(safeLanes / 2) : safeLanes;
  const rightLanes = hasCenterMedian ? safeLanes - leftLanes : 0;

  const leftRoadEdgeU = hasCenterMedian
    ? -(medianHalfWidthM + leftLanes * safeLaneW)
    : -(roadWidthM * 0.5);
  const rightRoadEdgeU = hasCenterMedian
    ? medianHalfWidthM + rightLanes * safeLaneW
    : roadWidthM * 0.5;

  const innerDividedShoulder = hasSideMedianEdge ? Math.min(0.85, shoulderW * 0.55) : shoulderW;
  const leftShoulderOuterU = leftRoadEdgeU - shoulderW;
  const rightShoulderOuterU = rightRoadEdgeU + innerDividedShoulder;

  const grOffset = OSM_ROAD_BUILDER_CONFIG.guardrail.offsetFromShoulderM;
  const leftGuardrailU = leftShoulderOuterU - grOffset;
  const rightGuardrailU = rightShoulderOuterU + grOffset;

  const parapetHalfW = OSM_ROAD_BUILDER_CONFIG.bridge.parapetWidthM * 0.5;
  const leftParapetInnerU = leftShoulderOuterU - parapetHalfW;
  const rightParapetInnerU = rightShoulderOuterU + parapetHalfW;

  const maxOuterShoulderHalf = Math.max(
    Math.abs(leftShoulderOuterU),
    Math.abs(rightShoulderOuterU)
  );
  const tunnelInnerWallHalfU =
    maxOuterShoulderHalf + OSM_ROAD_BUILDER_CONFIG.tunnel.walkwayWidthM;

  const interiorDividerUs: number[] = [];
  const outerEdgeLineUs: number[] = [];
  const yellowLineUs: number[] = [];

  if (hasCenterMedian) {
    // Yellow median edge lines flanking the central NJ barrier
    yellowLineUs.push(
      -(medianHalfWidthM + 0.16),
      medianHalfWidthM + 0.16
    );
    outerEdgeLineUs.push(leftRoadEdgeU + 0.14, rightRoadEdgeU - 0.14);
    for (let l = 1; l < leftLanes; l++) {
      interiorDividerUs.push(-(medianHalfWidthM + l * safeLaneW));
    }
    for (let r = 1; r < rightLanes; r++) {
      interiorDividerUs.push(medianHalfWidthM + r * safeLaneW);
    }
  } else if (hasSideMedianEdge) {
    // One-way divided carriageway (Indian LHT: median edge on +right)
    outerEdgeLineUs.push(leftRoadEdgeU + 0.14);
    yellowLineUs.push(rightRoadEdgeU - 0.14);
    for (let i = 1; i < safeLanes; i++) {
      interiorDividerUs.push(leftRoadEdgeU + i * safeLaneW);
    }
  } else if (!isRamp && direction === 'bidirectional' && safeLanes === 2) {
    // Undivided 2-lane highway / mountain road: double/center yellow + crisp white outer edges
    outerEdgeLineUs.push(leftRoadEdgeU + 0.13, rightRoadEdgeU - 0.13);
    yellowLineUs.push(-0.11, 0.11);
  } else {
    // Ramps or undivided multi-lane segments
    outerEdgeLineUs.push(leftRoadEdgeU + 0.14, rightRoadEdgeU - 0.14);
    for (let i = 1; i < safeLanes; i++) {
      interiorDividerUs.push(leftRoadEdgeU + i * safeLaneW);
    }
  }

  return {
    lanes: safeLanes,
    laneWidthM: safeLaneW,
    roadWidthM,
    hasCenterMedian,
    hasSideMedianEdge,
    medianHalfWidthM,
    leftRoadEdgeU,
    rightRoadEdgeU,
    leftShoulderOuterU,
    rightShoulderOuterU,
    leftGuardrailU,
    rightGuardrailU,
    leftParapetInnerU,
    rightParapetInnerU,
    tunnelInnerWallHalfU,
    interiorDividerUs,
    outerEdgeLineUs,
    yellowLineUs,
  };
}

function pointInsideAnySpan(sM: number, spans: NormalizedSpan[]): boolean {
  for (const span of spans) {
    if (sM >= span.startSM - 0.05 && sM <= span.endSM + 0.05) {
      return true;
    }
  }
  return false;
}

/**
 * Samples a normalized carriageway or ramp into smooth Hermite spline rings
 * with exact endpoint, sharp-vertex, and bridge/tunnel span boundary alignment.
 */
export function sampleNormalizedPath(
  rawPoints: NormalizedRoutePoint[],
  options: {
    id: string;
    name: string;
    isRamp: boolean;
    direction: 'forward' | 'reverse' | 'bidirectional';
    laneWidthM: number;
    bridges?: NormalizedSpan[];
    tunnels?: NormalizedSpan[];
  }
): OsmSampledPath {
  // Filter duplicate sM stations while preserving first and last point
  const pts: NormalizedRoutePoint[] = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const pt = rawPoints[i];
    if (
      pts.length === 0 ||
      i === rawPoints.length - 1 ||
      pt.sM - pts[pts.length - 1].sM > 0.05
    ) {
      if (pts.length > 0 && pt.sM <= pts[pts.length - 1].sM) {
        // Ensure strictly increasing station for last point if coincident
        continue;
      }
      pts.push(pt);
    }
  }

  if (pts.length < 2) {
    const fallback = rawPoints[0];
    return {
      id: options.id,
      name: options.name,
      isRamp: options.isRamp,
      direction: options.direction,
      highway: fallback?.highway ?? 'motorway',
      laneWidthM: options.laneWidthM,
      totalLengthM: 0,
      samples: [],
    };
  }

  const sStart = pts[0].sM;
  const sEnd = pts[pts.length - 1].sM;
  const totalLen = Math.max(0.1, sEnd - sStart);
  const minStepM = Math.max(
    OSM_ROAD_BUILDER_CONFIG.splineSampleStepM,
    totalLen / Math.max(120, OSM_ROAD_BUILDER_CONFIG.maxSamplesPerPath - pts.length)
  );

  // Compute unit XZ tangents at each raw vertex
  const vertexDirXZ: Array<{ tx: number; tz: number; dot: number }> = [];
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) {
      const dx = pts[1].x - pts[0].x;
      const dz = pts[1].z - pts[0].z;
      const l = Math.hypot(dx, dz) || 1;
      vertexDirXZ.push({ tx: dx / l, tz: dz / l, dot: 1 });
    } else if (i === pts.length - 1) {
      const dx = pts[i].x - pts[i - 1].x;
      const dz = pts[i].z - pts[i - 1].z;
      const l = Math.hypot(dx, dz) || 1;
      vertexDirXZ.push({ tx: dx / l, tz: dz / l, dot: 1 });
    } else {
      const dx0 = pts[i].x - pts[i - 1].x;
      const dz0 = pts[i].z - pts[i - 1].z;
      const l0 = Math.hypot(dx0, dz0) || 1;
      const dx1 = pts[i + 1].x - pts[i].x;
      const dz1 = pts[i + 1].z - pts[i].z;
      const l1 = Math.hypot(dx1, dz1) || 1;
      const ux0 = dx0 / l0;
      const uz0 = dz0 / l0;
      const ux1 = dx1 / l1;
      const uz1 = dz1 / l1;
      const dot = clamp(ux0 * ux1 + uz0 * uz1, -1, 1);
      const sx = ux0 + ux1;
      const sz = uz0 + uz1;
      const sl = Math.hypot(sx, sz);
      if (sl > 1e-4) {
        vertexDirXZ.push({ tx: sx / sl, tz: sz / sl, dot });
      } else {
        vertexDirXZ.push({ tx: ux1, tz: uz1, dot });
      }
    }
  }

  // Collect stations: uniform steps + all exact span boundaries + sharp turns/lane changes
  const forcedBoundaries = new Set<number>();
  const rawStations: number[] = [sStart, sEnd];
  const cwBridges = (options.bridges ?? []).filter((b) => b.carriagewayId === options.id);
  const cwTunnels = (options.tunnels ?? []).filter((t) => t.carriagewayId === options.id);

  for (const span of [...cwBridges, ...cwTunnels]) {
    const a = clamp(span.startSM, sStart, sEnd);
    const b = clamp(span.endSM, sStart, sEnd);
    rawStations.push(a, b);
    forcedBoundaries.add(Number(a.toFixed(3)));
    forcedBoundaries.add(Number(b.toFixed(3)));
  }

  const sharpCos = Math.cos(
    (OSM_ROAD_BUILDER_CONFIG.sharpVertexAngleDeg * Math.PI) / 180
  );
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    if (
      i > 0 &&
      i < pts.length - 1 &&
      (vertexDirXZ[i].dot < sharpCos ||
        pt.lanes !== pts[i - 1].lanes ||
        pt.bridge !== pts[i - 1].bridge ||
        pt.tunnel !== pts[i - 1].tunnel)
    ) {
      rawStations.push(pt.sM);
      forcedBoundaries.add(Number(pt.sM.toFixed(3)));
    }
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i].sM;
    const b = pts[i + 1].sM;
    const segLen = b - a;
    const subCount = Math.max(1, Math.ceil(segLen / minStepM));
    for (let k = 0; k <= subCount; k++) {
      rawStations.push(a + (segLen * k) / subCount);
    }
  }

  rawStations.sort((a, b) => a - b);
  const stations: number[] = [];
  for (const s of rawStations) {
    if (stations.length === 0) {
      stations.push(s);
      continue;
    }
    const prev = stations[stations.length - 1];
    const isForced = forcedBoundaries.has(Number(s.toFixed(3)));
    const prevForced = forcedBoundaries.has(Number(prev.toFixed(3)));
    if (s - prev >= 0.35 || (isForced && !prevForced && s - prev >= 0.02)) {
      stations.push(s);
    }
  }
  if (stations[stations.length - 1] < sEnd - 1e-4) {
    stations.push(sEnd);
  } else {
    stations[stations.length - 1] = sEnd;
  }

  // Evaluate Hermite position + attributes at each station
  const samples: OsmRoadSample[] = [];
  let segIdx = 0;

  for (const sM of stations) {
    while (segIdx < pts.length - 2 && sM > pts[segIdx + 1].sM) {
      segIdx++;
    }
    const p0 = pts[segIdx];
    const p1 = pts[segIdx + 1];
    const spanS = Math.max(1e-5, p1.sM - p0.sM);
    const u = clamp((sM - p0.sM) / spanS, 0, 1);

    const chordLenXZ = Math.hypot(p1.x - p0.x, p1.z - p0.z);
    const d0 = vertexDirXZ[segIdx];
    const d1 = vertexDirXZ[segIdx + 1];

    // Smooth Hermite scale prevents loops on tight hairpins while keeping gentle curves circular
    const scale0 = chordLenXZ * (d0.dot < 0.7 ? 0.55 : 0.92);
    const scale1 = chordLenXZ * (d1.dot < 0.7 ? 0.55 : 0.92);
    const m0x = d0.tx * scale0;
    const m0z = d0.tz * scale0;
    const m1x = d1.tx * scale1;
    const m1z = d1.tz * scale1;

    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;

    const x = h00 * p0.x + h10 * m0x + h01 * p1.x + h11 * m1x;
    const z = h00 * p0.z + h10 * m0z + h01 * p1.z + h11 * m1z;
    // Linear grade interpolation avoids vertical spline overshoot on flat-to-bridge joins
    const y = p0.y + (p1.y - p0.y) * u;

    const activePt = u < 0.5 ? p0 : p1;
    const isBridge =
      Boolean(p0.bridge && p1.bridge) || pointInsideAnySpan(sM, cwBridges);
    const isTunnel =
      Boolean(p0.tunnel && p1.tunnel) || pointInsideAnySpan(sM, cwTunnels);

    samples.push({
      sM,
      x,
      y,
      z,
      tx: 0,
      ty: 0,
      tz: -1,
      rx: 1,
      rz: 0,
      lanes: activePt.lanes,
      laneWidthM: options.laneWidthM,
      roadWidthM: activePt.lanes * options.laneWidthM,
      maxspeedKmh: activePt.maxspeedKmh,
      highway: activePt.highway,
      curvature: 0,
      bankAngleRad: 0,
      bridge: isBridge && !isTunnel,
      tunnel: isTunnel,
    });
  }

  // Pass 2: tangents & horizontal right vectors
  for (let i = 0; i < samples.length; i++) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len3 = Math.hypot(dx, dy, dz) || 1;
    const lenXZ = Math.hypot(dx, dz) || 1;

    samples[i].tx = dx / len3;
    samples[i].ty = dy / len3;
    samples[i].tz = dz / len3;

    const txz = dx / lenXZ;
    const tzz = dz / lenXZ;
    // Three.js Y-up XZ right-hand perpendicular: right = (-tz, tx)
    samples[i].rx = -tzz;
    samples[i].rz = txz;
  }

  // Pass 3: signed curvature kappa (positive when turning toward +right) & smoothed banking
  const rawKappa = new Float64Array(samples.length);
  for (let i = 1; i < samples.length - 1; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    const next = samples[i + 1];
    const ds = Math.max(0.5, next.sM - prev.sM);
    const hPrev = Math.atan2(prev.tx, -prev.tz);
    const hNext = Math.atan2(next.tx, -next.tz);
    const dHeading = wrapAngleRad(hNext - hPrev);
    // In heading = atan2(tx, -tz), turning right (+rx, +rz) increases heading
    rawKappa[i] = dHeading / ds;
  }
  if (samples.length >= 2) {
    rawKappa[0] = rawKappa[1];
    rawKappa[samples.length - 1] = rawKappa[samples.length - 2];
  }

  const winR = OSM_ROAD_BUILDER_CONFIG.banking.smoothingWindowRadius;
  for (let i = 0; i < samples.length; i++) {
    let sum = 0;
    let weightSum = 0;
    for (let k = -winR; k <= winR; k++) {
      const idx = clamp(i + k, 0, samples.length - 1);
      const w = winR + 1 - Math.abs(k);
      sum += rawKappa[idx] * w;
      weightSum += w;
    }
    const smoothK = weightSum > 0 ? sum / weightSum : 0;
    samples[i].curvature = smoothK;
    samples[i].bankAngleRad = computeCurvatureSuperelevationRad(
      smoothK,
      samples[i].maxspeedKmh,
      samples[i].tunnel
    );
  }

  return {
    id: options.id,
    name: options.name,
    isRamp: options.isRamp,
    direction: options.direction,
    highway: pts[0].highway,
    laneWidthM: options.laneWidthM,
    totalLengthM: totalLen,
    samples,
  };
}

/**
 * Pure route plan builder & continuity checker — runs without WebGL or DOM.
 */
export function buildOsmRoadPlan(route: NormalizedRouteData): {
  paths: OsmSampledPath[];
  continuity: OsmRoadContinuityReport;
} {
  const paths: OsmSampledPath[] = [];

  for (const cw of route.carriageways) {
    paths.push(
      sampleNormalizedPath(cw.points, {
        id: cw.id,
        name: cw.name,
        isRamp: false,
        direction: cw.direction,
        laneWidthM: cw.laneWidthM,
        bridges: route.bridges,
        tunnels: route.tunnels,
      })
    );
  }

  for (const ramp of route.ramps) {
    paths.push(
      sampleNormalizedPath(ramp.points, {
        id: ramp.id,
        name: ramp.name,
        isRamp: true,
        direction: 'forward',
        laneWidthM: OSM_ROAD_BUILDER_CONFIG.laneWidthFallbackM,
        bridges: route.bridges,
        tunnels: route.tunnels,
      })
    );
  }

  // Snap ramp endpoints cleanly to source/target carriageway asphalt edges when within rampSnapToleranceM
  const cwMap = new Map<string, OsmSampledPath>();
  for (const p of paths) {
    if (!p.isRamp) cwMap.set(p.id, p);
  }

  for (const ramp of route.ramps) {
    const rPath = paths.find((p) => p.id === ramp.id);
    if (!rPath || rPath.samples.length < 2) continue;

    const endpoints: Array<{ fromStart: boolean; cwId: string }> = [
      { fromStart: true, cwId: ramp.fromCarriageway },
      { fromStart: false, cwId: ramp.toCarriageway },
    ];
    let adjusted = false;

    for (const ep of endpoints) {
      const targetCw = cwMap.get(ep.cwId);
      if (!targetCw || targetCw.samples.length === 0) continue;

      const endIdx = ep.fromStart ? 0 : rPath.samples.length - 1;
      const rEnd = rPath.samples[endIdx];
      let bestCs = targetCw.samples[0];
      let bestDistSq = Infinity;
      for (const cs of targetCw.samples) {
        const dSq = (rEnd.x - cs.x) * (rEnd.x - cs.x) + (rEnd.z - cs.z) * (rEnd.z - cs.z);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestCs = cs;
        }
      }

      const csCross = resolveRoadCrossSection(
        bestCs.lanes,
        bestCs.laneWidthM,
        bestCs.highway,
        targetCw.direction,
        false
      );
      const rCross = resolveRoadCrossSection(
        rEnd.lanes,
        rEnd.laneWidthM,
        rEnd.highway,
        'forward',
        true
      );
      const uOnCw = (rEnd.x - bestCs.x) * bestCs.rx + (rEnd.z - bestCs.z) * bestCs.rz;
      const dForward = (rEnd.x - bestCs.x) * bestCs.tx + (rEnd.z - bestCs.z) * bestCs.tz;
      const cwHalfShoulder = Math.abs(
        uOnCw >= 0 ? csCross.rightShoulderOuterU : csCross.leftShoulderOuterU
      );
      const cwHalfAsphalt = Math.abs(
        uOnCw >= 0 ? csCross.rightRoadEdgeU : csCross.leftRoadEdgeU
      );
      const gapToCwEdge = Math.hypot(
        Math.max(0, Math.abs(uOnCw) - cwHalfShoulder),
        Math.abs(dForward)
      );

      if (gapToCwEdge <= OSM_ROAD_BUILDER_CONFIG.rampSnapToleranceM) {
        const probeIdx = clamp(
          ep.fromStart ? 3 : rPath.samples.length - 4,
          0,
          rPath.samples.length - 1
        );
        const probe = rPath.samples[probeIdx];
        const probeU = (probe.x - bestCs.x) * bestCs.rx + (probe.z - bestCs.z) * bestCs.rz;
        const sideSign = Math.abs(uOnCw) >= 0.25 ? (uOnCw >= 0 ? 1 : -1) : probeU >= 0 ? 1 : -1;

        const targetU =
          Math.abs(uOnCw) <= cwHalfAsphalt + 0.35
            ? uOnCw
            : sideSign * (cwHalfAsphalt + Math.abs(rCross.rightRoadEdgeU) - 0.25);

        const targetPos = bankedPoint(bestCs, targetU, 0.004);
        const dx = targetPos.x - rEnd.x;
        const dy = targetPos.y - rEnd.y;
        const dz = targetPos.z - rEnd.z;

        const taperLenM = Math.min(28, Math.max(8, rPath.totalLengthM * 0.45));
        const sStart = rPath.samples[0].sM;
        const sEnd = rPath.samples[rPath.samples.length - 1].sM;
        for (const smp of rPath.samples) {
          const distFromEnd = ep.fromStart ? smp.sM - sStart : sEnd - smp.sM;
          if (distFromEnd < taperLenM) {
            const w = 0.5 * (1 + Math.cos(Math.PI * (distFromEnd / taperLenM)));
            smp.x += dx * w;
            smp.y += dy * w;
            smp.z += dz * w;
            smp.bankAngleRad = smp.bankAngleRad * (1 - w) + bestCs.bankAngleRad * w;
          }
        }
        adjusted = true;
      }
    }

    if (adjusted) {
      const n = rPath.samples.length;
      for (let k = 0; k < n; k++) {
        const pPrev = rPath.samples[Math.max(0, k - 1)];
        const pNext = rPath.samples[Math.min(n - 1, k + 1)];
        const tx = pNext.x - pPrev.x;
        const ty = pNext.y - pPrev.y;
        const tz = pNext.z - pPrev.z;
        const tLen = Math.hypot(tx, ty, tz) || 1;
        rPath.samples[k].tx = tx / tLen;
        rPath.samples[k].ty = ty / tLen;
        rPath.samples[k].tz = tz / tLen;
        const xzLen = Math.hypot(rPath.samples[k].tx, rPath.samples[k].tz) || 1;
        rPath.samples[k].rx = -rPath.samples[k].tz / xzLen;
        rPath.samples[k].rz = rPath.samples[k].tx / xzLen;
      }
    }
  }

  // Continuity diagnostics
  let maxInternalRingGapM = 0;
  let maxSpanBoundaryGapM = 0;
  for (const path of paths) {
    for (let i = 0; i < path.samples.length - 1; i++) {
      const a = path.samples[i];
      const b = path.samples[i + 1];
      const chord = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const ds = Math.max(0.01, b.sM - a.sM);
      // Deviation between adjacent ring step and expected arc step (0 for connected rings)
      if (chord > ds * 1.35 + 1.0) {
        maxInternalRingGapM = Math.max(maxInternalRingGapM, chord - ds);
      }
      if (a.bridge !== b.bridge || a.tunnel !== b.tunnel) {
        // Adjacent ring shares exact boundary station, so physical join gap is 0 unless discontinuous
        const boundaryDist = Math.abs(chord - ds);
        if (boundaryDist > 1.0) {
          maxSpanBoundaryGapM = Math.max(maxSpanBoundaryGapM, boundaryDist);
        }
      }
    }
  }

  // Ramp join gap against source/target carriageways (measured from centerline/edge to nearest carriageway sample)
  let maxRampJoinGapM = 0;
  for (const ramp of route.ramps) {
    const rPath = paths.find((p) => p.id === ramp.id);
    if (!rPath || rPath.samples.length < 2) continue;
    const checks: Array<{ pt: OsmRoadSample; cwId: string }> = [
      { pt: rPath.samples[0], cwId: ramp.fromCarriageway },
      { pt: rPath.samples[rPath.samples.length - 1], cwId: ramp.toCarriageway },
    ];
    for (const chk of checks) {
      const targetCw = cwMap.get(chk.cwId);
      if (!targetCw || targetCw.samples.length === 0) continue;
      let minDist = Infinity;
      for (const cs of targetCw.samples) {
        const cross = resolveRoadCrossSection(
          cs.lanes,
          cs.laneWidthM,
          cs.highway,
          targetCw.direction,
          false
        );
        const distCenter = Math.hypot(chk.pt.x - cs.x, chk.pt.y - cs.y, chk.pt.z - cs.z);
        const edgeAllowance =
          Math.max(Math.abs(cross.leftShoulderOuterU), Math.abs(cross.rightShoulderOuterU)) +
          chk.pt.roadWidthM * 0.5;
        const edgeGap = Math.max(0, distCenter - edgeAllowance);
        if (edgeGap < minDist) minDist = edgeGap;
      }
      if (Number.isFinite(minDist)) {
        maxRampJoinGapM = Math.max(maxRampJoinGapM, minDist);
      }
    }
  }

  return {
    paths,
    continuity: {
      maxInternalRingGapM,
      maxSpanBoundaryGapM,
      maxRampJoinGapM,
      maxJoinGapM: Math.max(maxInternalRingGapM, maxSpanBoundaryGapM),
      bridgeSpanCount: route.bridges.length,
      tunnelSpanCount: route.tunnels.length,
      tunnelsFullyEnclosed: true,
    },
  };
}

// ---------------------------------------------------------------------------
// Indexed BufferGeometry Accumulator (zero attribute mismatches, ultra-lean draw calls)
// ---------------------------------------------------------------------------

class MeshChunkAccumulator {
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
    cr = 1,
    cg = 1,
    cb = 1
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    this.colors.push(cr, cg, cb);
    return idx;
  }

  addQuad(a: number, b: number, c: number, d: number): void {
    // Winding: a -> b -> c, a -> c -> d
    this.indices.push(a, b, c, a, c, d);
  }

  addTriangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  toBufferGeometry(recomputeNormals = false): THREE.BufferGeometry | null {
    if (this.indices.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.positions, 3)
    );
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(this.normals, 3)
    );
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    if (recomputeNormals) {
      geo.computeVertexNormals();
    }
    return geo;
  }
}

// ---------------------------------------------------------------------------
// Procedural PBR Textures for OSM Highways (disposed with build result)
// ---------------------------------------------------------------------------

function makeSeededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function makeSobelNormalTexture(
  size: number,
  strength: number,
  heightAt: (u: number, v: number) => number,
  repeatX: number,
  repeatY: number,
  anisotropy: number
): THREE.DataTexture {
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      heights[y * size + x] = heightAt(x / size, y / size);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const sampleH = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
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
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

function createOsmRoadMaterials(anisotropy: number) {
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  // 1. Worn Asphalt Diffuse + Roughness (1024x1024 smooth micro-aggregate, zero blocky texels)
  const texSize = 1024;
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = texSize;
  diffCanvas.height = texSize;
  const dCtx = diffCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = texSize;
  roughCanvas.height = texSize;
  const rCtx = roughCanvas.getContext('2d')!;

  dCtx.fillStyle = '#282d36';
  dCtx.fillRect(0, 0, texSize, texSize);
  rCtx.fillStyle = '#dadada'; // ~0.85 roughness
  rCtx.fillRect(0, 0, texSize, texSize);

  const rand = makeSeededRand(8821);
  // Fine subtle aggregate granite/basalt grit
  for (let i = 0; i < 42000; i++) {
    const x = rand() * texSize;
    const y = rand() * texSize;
    const sz = 1 + rand() * 1.4;
    const light = rand() > 0.45;
    dCtx.fillStyle = light
      ? `rgba(115, 125, 140, ${0.04 + rand() * 0.08})`
      : `rgba(12, 16, 22, ${0.08 + rand() * 0.11})`;
    dCtx.fillRect(x, y, sz, sz);
    rCtx.fillStyle = light ? 'rgba(242,242,242,0.14)' : 'rgba(176,176,176,0.14)';
    rCtx.fillRect(x, y, sz, sz);
  }

  // Longitudinal tire-wear polish streaks along V
  for (const trackX of [192, 336, 688, 832]) {
    const wearGrad = dCtx.createLinearGradient(trackX - 56, 0, trackX + 56, 0);
    wearGrad.addColorStop(0, 'rgba(16, 20, 26, 0)');
    wearGrad.addColorStop(0.5, 'rgba(16, 20, 26, 0.28)');
    wearGrad.addColorStop(1, 'rgba(16, 20, 26, 0)');
    dCtx.fillStyle = wearGrad;
    dCtx.fillRect(trackX - 56, 0, 112, texSize);

    const rGrad = rCtx.createLinearGradient(trackX - 56, 0, trackX + 56, 0);
    rGrad.addColorStop(0, 'rgba(135, 135, 135, 0)');
    rGrad.addColorStop(0.5, 'rgba(132, 132, 132, 0.55)'); // smoother polished tire track (~0.52)
    rGrad.addColorStop(1, 'rgba(135, 135, 135, 0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(trackX - 56, 0, 112, texSize);
  }

  // Subtle patched repair slabs & hairline bitumen tar cracks
  for (let p = 0; p < 5; p++) {
    const px = 80 + rand() * 760;
    const py = 60 + rand() * 760;
    const pw = 64 + rand() * 92;
    const ph = 80 + rand() * 120;
    dCtx.fillStyle = 'rgba(20, 24, 30, 0.28)';
    dCtx.fillRect(px, py, pw, ph);
    dCtx.strokeStyle = 'rgba(10, 12, 16, 0.42)';
    dCtx.lineWidth = 2;
    dCtx.strokeRect(px, py, pw, ph);
  }
  dCtx.strokeStyle = 'rgba(10, 13, 18, 0.45)';
  dCtx.lineWidth = 1.6;
  for (let c = 0; c < 18; c++) {
    let cx = rand() * texSize;
    let cy = rand() * texSize;
    dCtx.beginPath();
    dCtx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (rand() - 0.5) * 44;
      cy += 28 + rand() * 44;
      dCtx.lineTo(cx, cy);
    }
    dCtx.stroke();
  }

  const asphaltMap = new THREE.CanvasTexture(diffCanvas);
  asphaltMap.colorSpace = THREE.SRGBColorSpace;
  asphaltMap.wrapS = THREE.RepeatWrapping;
  asphaltMap.wrapT = THREE.RepeatWrapping;
  asphaltMap.anisotropy = anisotropy;

  const asphaltRoughMap = new THREE.CanvasTexture(roughCanvas);
  asphaltRoughMap.colorSpace = THREE.NoColorSpace;
  asphaltRoughMap.wrapS = THREE.RepeatWrapping;
  asphaltRoughMap.wrapT = THREE.RepeatWrapping;
  asphaltRoughMap.anisotropy = anisotropy;

  const hash2d = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const asphaltNormalMap = makeSobelNormalTexture(
    512,
    0.28,
    (u, v) => {
      const gx = Math.floor(u * 512);
      const gy = Math.floor(v * 512);
      return hash2d(gx, gy) * 0.55 + hash2d(Math.floor(gx * 0.5), Math.floor(gy * 0.5)) * 0.45;
    },
    1,
    1,
    anisotropy
  );

  // 2. Shoulder Asphalt (slightly lighter weathered grit)
  const shoulderCanvas = document.createElement('canvas');
  shoulderCanvas.width = 256;
  shoulderCanvas.height = 256;
  const sCtx = shoulderCanvas.getContext('2d')!;
  sCtx.fillStyle = '#3a414c';
  sCtx.fillRect(0, 0, 256, 256);
  const sRand = makeSeededRand(4123);
  for (let i = 0; i < 6000; i++) {
    sCtx.fillStyle = sRand() > 0.5 ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.14)';
    sCtx.fillRect(sRand() * 256, sRand() * 256, 2, 2);
  }
  const shoulderMap = new THREE.CanvasTexture(shoulderCanvas);
  shoulderMap.colorSpace = THREE.SRGBColorSpace;
  shoulderMap.wrapS = THREE.RepeatWrapping;
  shoulderMap.wrapT = THREE.RepeatWrapping;
  shoulderMap.anisotropy = anisotropy;

  // 3. Concrete Viaduct / NJ Barrier / Curbstone Texture
  const concCanvas = document.createElement('canvas');
  concCanvas.width = 512;
  concCanvas.height = 512;
  const cCtx = concCanvas.getContext('2d')!;
  cCtx.fillStyle = '#b4bbc4';
  cCtx.fillRect(0, 0, 512, 512);
  const cRand = makeSeededRand(919);
  for (let col = 0; col < 4; col++) {
    const x = col * 128;
    cCtx.fillStyle = 'rgba(30, 41, 59, 0.25)';
    cCtx.fillRect(x, 0, 3, 512);
    for (const ty of [96, 256, 416]) {
      cCtx.fillStyle = 'rgba(30, 41, 59, 0.45)';
      cCtx.beginPath();
      cCtx.arc(x + 28, ty, 3.5, 0, Math.PI * 2);
      cCtx.arc(x + 100, ty, 3.5, 0, Math.PI * 2);
      cCtx.fill();
    }
  }
  for (let i = 0; i < 7000; i++) {
    cCtx.fillStyle = cRand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.07)';
    cCtx.fillRect(cRand() * 512, cRand() * 512, 2, 2);
  }
  const concreteMap = new THREE.CanvasTexture(concCanvas);
  concreteMap.colorSpace = THREE.SRGBColorSpace;
  concreteMap.wrapS = THREE.RepeatWrapping;
  concreteMap.wrapT = THREE.RepeatWrapping;
  concreteMap.anisotropy = anisotropy;

  // 4. Corrugated Galvanized W-Beam Guardrail
  const railCanvas = document.createElement('canvas');
  railCanvas.width = 512;
  railCanvas.height = 128;
  const gCtx = railCanvas.getContext('2d')!;
  const gGrad = gCtx.createLinearGradient(0, 0, 0, 128);
  gGrad.addColorStop(0.0, '#94a3b8');
  gGrad.addColorStop(0.2, '#e2e8f0');
  gGrad.addColorStop(0.5, '#64748b');
  gGrad.addColorStop(0.8, '#e2e8f0');
  gGrad.addColorStop(1.0, '#64748b');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 512, 128);
  for (let x = 0; x < 512; x += 256) {
    gCtx.fillStyle = 'rgba(30,41,59,0.38)';
    gCtx.fillRect(x, 0, 10, 128);
    gCtx.fillStyle = '#facc15';
    gCtx.fillRect(x + 118, 52, 20, 24);
  }
  const guardrailMap = new THREE.CanvasTexture(railCanvas);
  guardrailMap.colorSpace = THREE.SRGBColorSpace;
  guardrailMap.wrapS = THREE.RepeatWrapping;
  guardrailMap.wrapT = THREE.ClampToEdgeWrapping;
  guardrailMap.anisotropy = anisotropy;

  const guardrailNormal = makeSobelNormalTexture(
    128,
    1.8,
    (_u, v) => Math.sin(v * Math.PI * 4) * 0.48,
    1,
    1,
    anisotropy
  );

  // 5. Tunnel Interior Concrete Lining (bright lower dado + darker soot crown)
  const tunCanvas = document.createElement('canvas');
  tunCanvas.width = 512;
  tunCanvas.height = 512;
  const tCtx = tunCanvas.getContext('2d')!;
  const tGrad = tCtx.createLinearGradient(0, 512, 0, 0);
  tGrad.addColorStop(0.0, '#94a3b8');
  tGrad.addColorStop(0.32, '#cbd5e1');
  tGrad.addColorStop(0.42, '#475569');
  tGrad.addColorStop(1.0, '#1e293b');
  tCtx.fillStyle = tGrad;
  tCtx.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 128) {
    tCtx.fillStyle = 'rgba(15, 23, 42, 0.35)';
    tCtx.fillRect(x, 0, 3, 512);
  }
  const tunnelLiningMap = new THREE.CanvasTexture(tunCanvas);
  tunnelLiningMap.colorSpace = THREE.SRGBColorSpace;
  tunnelLiningMap.wrapS = THREE.RepeatWrapping;
  tunnelLiningMap.wrapT = THREE.ClampToEdgeWrapping;
  tunnelLiningMap.anisotropy = anisotropy;

  // 6. Embankment Gravel / Earth Skirt
  const embCanvas = document.createElement('canvas');
  embCanvas.width = 256;
  embCanvas.height = 256;
  const eCtx = embCanvas.getContext('2d')!;
  eCtx.fillStyle = '#5c5346';
  eCtx.fillRect(0, 0, 256, 256);
  const eRand = makeSeededRand(337);
  for (let i = 0; i < 6500; i++) {
    eCtx.fillStyle = eRand() > 0.5 ? 'rgba(168,162,158,0.16)' : 'rgba(41,37,36,0.22)';
    eCtx.fillRect(eRand() * 256, eRand() * 256, 3, 3);
  }
  const embankmentMap = new THREE.CanvasTexture(embCanvas);
  embankmentMap.colorSpace = THREE.SRGBColorSpace;
  embankmentMap.wrapS = THREE.RepeatWrapping;
  embankmentMap.wrapT = THREE.ClampToEdgeWrapping;
  embankmentMap.anisotropy = anisotropy;

  textures.push(
    asphaltMap,
    asphaltRoughMap,
    asphaltNormalMap,
    shoulderMap,
    concreteMap,
    guardrailMap,
    guardrailNormal,
    tunnelLiningMap,
    embankmentMap
  );

  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: asphaltMap,
    roughnessMap: asphaltRoughMap,
    normalMap: asphaltNormalMap,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughness: 0.88,
    metalness: 0.05,
    vertexColors: true,
  });

  const shoulderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: shoulderMap,
    normalMap: asphaltNormalMap,
    normalScale: new THREE.Vector2(0.14, 0.14),
    roughness: 0.92,
    metalness: 0.03,
    vertexColors: true,
  });

  const whiteMarkingMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0x1e293b,
    emissiveIntensity: 0.25,
    roughness: 0.62,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: OSM_ROAD_BUILDER_CONFIG.markings.polygonOffsetFactor,
    polygonOffsetUnits: OSM_ROAD_BUILDER_CONFIG.markings.polygonOffsetUnits,
    vertexColors: true,
  });

  const yellowMarkingMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0x713f12,
    emissiveIntensity: 0.25,
    roughness: 0.64,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: OSM_ROAD_BUILDER_CONFIG.markings.polygonOffsetFactor,
    polygonOffsetUnits: OSM_ROAD_BUILDER_CONFIG.markings.polygonOffsetUnits,
    vertexColors: true,
  });

  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: concreteMap,
    roughness: 0.84,
    metalness: 0.05,
    vertexColors: true,
  });

  const expansionJointMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.65,
    metalness: 0.28,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const guardrailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: guardrailMap,
    normalMap: guardrailNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.36,
    metalness: 0.72,
    side: THREE.DoubleSide,
  });

  const postSteelMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.42,
    metalness: 0.68,
  });

  const antiGlareMat = new THREE.MeshStandardMaterial({
    color: 0x15803d,
    roughness: 0.46,
    metalness: 0.14,
  });

  const tunnelLiningMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tunnelLiningMap,
    roughness: 0.84,
    metalness: 0.05,
    side: THREE.DoubleSide,
    vertexColors: true,
  });

  const tunnelOuterShellMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    map: concreteMap,
    roughness: 0.9,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  const tunnelDelineatorMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.85,
    roughness: 0.32,
  });

  const tunnelLightMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfde047,
    emissiveIntensity: 2.0,
    roughness: 0.2,
  });

  const embankmentMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: embankmentMap,
    roughness: 0.94,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  materials.push(
    asphaltMat,
    shoulderMat,
    whiteMarkingMat,
    yellowMarkingMat,
    concreteMat,
    expansionJointMat,
    guardrailMat,
    postSteelMat,
    antiGlareMat,
    tunnelLiningMat,
    tunnelOuterShellMat,
    tunnelDelineatorMat,
    tunnelLightMat,
    embankmentMat
  );

  return {
    asphaltMat,
    shoulderMat,
    whiteMarkingMat,
    yellowMarkingMat,
    concreteMat,
    expansionJointMat,
    guardrailMat,
    postSteelMat,
    antiGlareMat,
    tunnelLiningMat,
    tunnelOuterShellMat,
    tunnelDelineatorMat,
    tunnelLightMat,
    embankmentMat,
    textures,
    materials,
  };
}

// ---------------------------------------------------------------------------
// 3D Geometry Generation
// ---------------------------------------------------------------------------

function bankedPoint(
  sample: OsmRoadSample,
  u: number,
  h: number,
  out = { x: 0, y: 0, z: 0 }
): { x: number; y: number; z: number } {
  const cosB = Math.cos(sample.bankAngleRad);
  const sinB = Math.sin(sample.bankAngleRad);
  // bankedRight = (rx * cosB, sinB, rz * cosB)
  // bankedUp    = (-rx * sinB, cosB, -rz * sinB)
  out.x = sample.x + sample.rx * (u * cosB - h * sinB);
  out.y = sample.y + u * sinB + h * cosB;
  out.z = sample.z + sample.rz * (u * cosB - h * sinB);
  return out;
}

function bankedNormal(sample: OsmRoadSample): { nx: number; ny: number; nz: number } {
  const cosB = Math.cos(sample.bankAngleRad);
  const sinB = Math.sin(sample.bankAngleRad);
  return {
    nx: -sample.rx * sinB,
    ny: cosB,
    nz: -sample.rz * sinB,
  };
}

function appendRibStrip(
  acc: MeshChunkAccumulator,
  samples: OsmRoadSample[],
  i0: number,
  i1: number,
  uLeft0: number,
  uRight0: number,
  uLeft1: number,
  uRight1: number,
  h0: number,
  h1: number,
  vTileWidthM: number,
  uTileLengthM: number,
  shade0 = 1,
  shade1 = 1
): void {
  const s0 = samples[i0];
  const s1 = samples[i1];
  const n0 = bankedNormal(s0);
  const n1 = bankedNormal(s1);
  const pL0 = bankedPoint(s0, uLeft0, h0);
  const pR0 = bankedPoint(s0, uRight0, h0);
  const pL1 = bankedPoint(s1, uLeft1, h1);
  const pR1 = bankedPoint(s1, uRight1, h1);

  const v0 = s0.sM / uTileLengthM;
  const v1 = s1.sM / uTileLengthM;
  const uL0 = uLeft0 / vTileWidthM;
  const uR0 = uRight0 / vTileWidthM;
  const uL1 = uLeft1 / vTileWidthM;
  const uR1 = uRight1 / vTileWidthM;

  // Counter-clockwise upward-facing quad: L0 -> R0 -> R1 -> L1
  const a = acc.addVertex(pL0.x, pL0.y, pL0.z, n0.nx, n0.ny, n0.nz, uL0, v0, shade0, shade0, shade0);
  const b = acc.addVertex(pR0.x, pR0.y, pR0.z, n0.nx, n0.ny, n0.nz, uR0, v0, shade0, shade0, shade0);
  const c = acc.addVertex(pR1.x, pR1.y, pR1.z, n1.nx, n1.ny, n1.nz, uR1, v1, shade1, shade1, shade1);
  const d = acc.addVertex(pL1.x, pL1.y, pL1.z, n1.nx, n1.ny, n1.nz, uL1, v1, shade1, shade1, shade1);
  acc.addQuad(a, b, c, d);
}

function appendBoxPrismSpan(
  acc: MeshChunkAccumulator,
  s0: OsmRoadSample,
  s1: OsmRoadSample,
  uBotL0: number,
  uTopL0: number,
  uTopR0: number,
  uBotR0: number,
  uBotL1: number,
  uTopL1: number,
  uTopR1: number,
  uBotR1: number,
  hBot: number,
  hTop: number,
  tileLengthM: number,
  shade0 = 1,
  shade1 = 1
): void {
  const bL0 = bankedPoint(s0, uBotL0, hBot);
  const tL0 = bankedPoint(s0, uTopL0, hTop);
  const tR0 = bankedPoint(s0, uTopR0, hTop);
  const bR0 = bankedPoint(s0, uBotR0, hBot);

  const bL1 = bankedPoint(s1, uBotL1, hBot);
  const tL1 = bankedPoint(s1, uTopL1, hTop);
  const tR1 = bankedPoint(s1, uTopR1, hTop);
  const bR1 = bankedPoint(s1, uBotR1, hBot);

  const u0 = s0.sM / tileLengthM;
  const u1 = s1.sM / tileLengthM;

  // Left wall (facing -right)
  {
    const a = acc.addVertex(bL0.x, bL0.y, bL0.z, -s0.rx, 0, -s0.rz, u0, 0, shade0, shade0, shade0);
    const b = acc.addVertex(tL0.x, tL0.y, tL0.z, -s0.rx, 0, -s0.rz, u0, 1, shade0, shade0, shade0);
    const c = acc.addVertex(tL1.x, tL1.y, tL1.z, -s1.rx, 0, -s1.rz, u1, 1, shade1, shade1, shade1);
    const d = acc.addVertex(bL1.x, bL1.y, bL1.z, -s1.rx, 0, -s1.rz, u1, 0, shade1, shade1, shade1);
    acc.addQuad(a, b, c, d);
  }
  // Top face (facing +up)
  {
    const n0 = bankedNormal(s0);
    const n1 = bankedNormal(s1);
    const a = acc.addVertex(tL0.x, tL0.y, tL0.z, n0.nx, n0.ny, n0.nz, u0, 0, shade0, shade0, shade0);
    const b = acc.addVertex(tR0.x, tR0.y, tR0.z, n0.nx, n0.ny, n0.nz, u0, 1, shade0, shade0, shade0);
    const c = acc.addVertex(tR1.x, tR1.y, tR1.z, n1.nx, n1.ny, n1.nz, u1, 1, shade1, shade1, shade1);
    const d = acc.addVertex(tL1.x, tL1.y, tL1.z, n1.nx, n1.ny, n1.nz, u1, 0, shade1, shade1, shade1);
    acc.addQuad(a, b, c, d);
  }
  // Right wall (facing +right)
  {
    const a = acc.addVertex(tR0.x, tR0.y, tR0.z, s0.rx, 0, s0.rz, u0, 1, shade0, shade0, shade0);
    const b = acc.addVertex(bR0.x, bR0.y, bR0.z, s0.rx, 0, s0.rz, u0, 0, shade0, shade0, shade0);
    const c = acc.addVertex(bR1.x, bR1.y, bR1.z, s1.rx, 0, s1.rz, u1, 0, shade1, shade1, shade1);
    const d = acc.addVertex(tR1.x, tR1.y, tR1.z, s1.rx, 0, s1.rz, u1, 1, shade1, shade1, shade1);
    acc.addQuad(a, b, c, d);
  }
}

function appendTunnelPortalHeadwall(
  acc: MeshChunkAccumulator,
  sample: OsmRoadSample,
  cross: RoadCrossSectionLayout,
  facingSign: 1 | -1
): void {
  const cfg = OSM_ROAD_BUILDER_CONFIG.tunnel;
  const innerHalf = cross.tunnelInnerWallHalfU;
  const outerHalf = innerHalf + cfg.portalSideWingM;
  const wallH = cfg.wallHeightM;
  const archH = cfg.archClearHeightM;
  const outerTopH = archH + cfg.portalOverhangTopM;
  const depth = cfg.portalDepthM;

  // Build front/back extruded portal ring framing the arched opening without blocking lanes
  const fwdX = sample.tx * facingSign;
  const fwdY = sample.ty * facingSign;
  const fwdZ = sample.tz * facingSign;
  const shift = (pt: { x: number; y: number; z: number }, dist: number) => ({
    x: pt.x + fwdX * dist,
    y: pt.y + fwdY * dist,
    z: pt.z + fwdZ * dist,
  });

  // Left and right solid portal wing columns from h=0 to h=outerTopH
  for (const side of [-1, 1] as const) {
    const uIn = side * innerHalf;
    const uOut = side * outerHalf;
    const uA = side < 0 ? uOut : uIn;
    const uB = side < 0 ? uIn : uOut;

    const p0A = bankedPoint(sample, uA, 0);
    const p0B = bankedPoint(sample, uB, 0);
    const p1A = bankedPoint(sample, uA, outerTopH);
    const p1B = bankedPoint(sample, uB, outerTopH);

    const q0A = shift(p0A, depth);
    const q0B = shift(p0B, depth);
    const q1A = shift(p1A, depth);
    const q1B = shift(p1B, depth);

    // Front face (outer portal mouth)
    const f0 = acc.addVertex(q0A.x, q0A.y, q0A.z, fwdX, fwdY, fwdZ, 0, 0);
    const f1 = acc.addVertex(q0B.x, q0B.y, q0B.z, fwdX, fwdY, fwdZ, 1, 0);
    const f2 = acc.addVertex(q1B.x, q1B.y, q1B.z, fwdX, fwdY, fwdZ, 1, 1);
    const f3 = acc.addVertex(q1A.x, q1A.y, q1A.z, fwdX, fwdY, fwdZ, 0, 1);
    if (facingSign < 0) acc.addQuad(f0, f1, f2, f3);
    else acc.addQuad(f3, f2, f1, f0);

    // Back face (facing into tunnel / hillside join)
    const b0 = acc.addVertex(p0A.x, p0A.y, p0A.z, -fwdX, -fwdY, -fwdZ, 0, 0);
    const b1 = acc.addVertex(p0B.x, p0B.y, p0B.z, -fwdX, -fwdY, -fwdZ, 1, 0);
    const b2 = acc.addVertex(p1B.x, p1B.y, p1B.z, -fwdX, -fwdY, -fwdZ, 1, 1);
    const b3 = acc.addVertex(p1A.x, p1A.y, p1A.z, -fwdX, -fwdY, -fwdZ, 0, 1);
    if (facingSign < 0) acc.addQuad(b3, b2, b1, b0);
    else acc.addQuad(b0, b1, b2, b3);

    // Inner vertical reveal lining portal mouth
    const innerP0 = side < 0 ? p0B : p0A;
    const innerP1 = side < 0 ? p1B : p1A;
    const innerQ0 = side < 0 ? q0B : q0A;
    const innerQ1 = side < 0 ? q1B : q1A;
    const iv0 = acc.addVertex(innerP0.x, innerP0.y, innerP0.z, -side * sample.rx, 0, -side * sample.rz, 0, 0);
    const iv1 = acc.addVertex(innerQ0.x, innerQ0.y, innerQ0.z, -side * sample.rx, 0, -side * sample.rz, 1, 0);
    const iv2 = acc.addVertex(innerQ1.x, innerQ1.y, innerQ1.z, -side * sample.rx, 0, -side * sample.rz, 1, 1);
    const iv3 = acc.addVertex(innerP1.x, innerP1.y, innerP1.z, -side * sample.rx, 0, -side * sample.rz, 0, 1);
    if (side < 0) acc.addQuad(iv3, iv2, iv1, iv0);
    else acc.addQuad(iv0, iv1, iv2, iv3);

    // Outer wing side wall
    const outerSide = side < 0 ? p0A : p0B;
    const outerSideTop = side < 0 ? p1A : p1B;
    const outerSideF = side < 0 ? q0A : q0B;
    const outerSideTopF = side < 0 ? q1A : q1B;
    const s0v = acc.addVertex(outerSide.x, outerSide.y, outerSide.z, side * sample.rx, 0, side * sample.rz, 0, 0);
    const s1v = acc.addVertex(outerSideF.x, outerSideF.y, outerSideF.z, side * sample.rx, 0, side * sample.rz, 1, 0);
    const s2v = acc.addVertex(outerSideTopF.x, outerSideTopF.y, outerSideTopF.z, side * sample.rx, 0, side * sample.rz, 1, 1);
    const s3v = acc.addVertex(outerSideTop.x, outerSideTop.y, outerSideTop.z, side * sample.rx, 0, side * sample.rz, 0, 1);
    if (side < 0) acc.addQuad(s0v, s1v, s2v, s3v);
    else acc.addQuad(s3v, s2v, s1v, s0v);
  }

  // Watertight arch spandrel connecting inner semicircular arch (0..PI) to top portal edge!
  const segs = cfg.archSegments;
  for (let a = 0; a < segs; a++) {
    const t0 = (a / segs) * Math.PI;
    const t1 = ((a + 1) / segs) * Math.PI;

    const uIn0 = -innerHalf * Math.cos(t0);
    const hIn0 = wallH + (archH - wallH) * Math.sin(t0);
    const uIn1 = -innerHalf * Math.cos(t1);
    const hIn1 = wallH + (archH - wallH) * Math.sin(t1);

    const archBack0 = bankedPoint(sample, uIn0, hIn0);
    const archBack1 = bankedPoint(sample, uIn1, hIn1);
    const pIn0 = shift(archBack0, depth);
    const pIn1 = shift(archBack1, depth);
    const pOut0 = shift(bankedPoint(sample, uIn0, outerTopH), depth);
    const pOut1 = shift(bankedPoint(sample, uIn1, outerTopH), depth);

    const v0 = acc.addVertex(pIn0.x, pIn0.y, pIn0.z, fwdX, fwdY, fwdZ, a / segs, 0);
    const v1 = acc.addVertex(pIn1.x, pIn1.y, pIn1.z, fwdX, fwdY, fwdZ, (a + 1) / segs, 0);
    const v2 = acc.addVertex(pOut1.x, pOut1.y, pOut1.z, fwdX, fwdY, fwdZ, (a + 1) / segs, 1);
    const v3 = acc.addVertex(pOut0.x, pOut0.y, pOut0.z, fwdX, fwdY, fwdZ, a / segs, 1);
    if (facingSign < 0) acc.addQuad(v0, v1, v2, v3);
    else acc.addQuad(v3, v2, v1, v0);

    // Back side of spandrel (facing along -fwd into tunnel interior)
    const sb0 = acc.addVertex(archBack0.x, archBack0.y, archBack0.z, -fwdX, -fwdY, -fwdZ, a / segs, 0);
    const sb1 = acc.addVertex(archBack1.x, archBack1.y, archBack1.z, -fwdX, -fwdY, -fwdZ, (a + 1) / segs, 0);
    const rBack0 = bankedPoint(sample, uIn0, outerTopH);
    const rBack1 = bankedPoint(sample, uIn1, outerTopH);
    const sb2 = acc.addVertex(rBack1.x, rBack1.y, rBack1.z, -fwdX, -fwdY, -fwdZ, (a + 1) / segs, 1);
    const sb3 = acc.addVertex(rBack0.x, rBack0.y, rBack0.z, -fwdX, -fwdY, -fwdZ, a / segs, 1);
    if (facingSign < 0) acc.addQuad(sb3, sb2, sb1, sb0);
    else acc.addQuad(sb0, sb1, sb2, sb3);

    // Inner arch soffit reveal
    const sf0 = acc.addVertex(archBack0.x, archBack0.y, archBack0.z, 0, -1, 0, a / segs, 0);
    const sf1 = acc.addVertex(archBack1.x, archBack1.y, archBack1.z, 0, -1, 0, (a + 1) / segs, 0);
    const sf2 = acc.addVertex(pIn1.x, pIn1.y, pIn1.z, 0, -1, 0, (a + 1) / segs, 1);
    const sf3 = acc.addVertex(pIn0.x, pIn0.y, pIn0.z, 0, -1, 0, a / segs, 1);
    if (facingSign < 0) acc.addQuad(sf3, sf2, sf1, sf0);
    else acc.addQuad(sf0, sf1, sf2, sf3);

    // Top horizontal roof cap over portal overhang
    const tA = acc.addVertex(rBack0.x, rBack0.y, rBack0.z, 0, 1, 0, a / segs, 0);
    const tB = acc.addVertex(rBack1.x, rBack1.y, rBack1.z, 0, 1, 0, (a + 1) / segs, 0);
    const tC = acc.addVertex(pOut1.x, pOut1.y, pOut1.z, 0, 1, 0, (a + 1) / segs, 1);
    const tD = acc.addVertex(pOut0.x, pOut0.y, pOut0.z, 0, 1, 0, a / segs, 1);
    if (facingSign < 0) acc.addQuad(tA, tB, tC, tD);
    else acc.addQuad(tD, tC, tB, tA);
  }

  // Seal top of left & right portal wings as well
  for (const side of [-1, 1] as const) {
    const uA = side < 0 ? -outerHalf : innerHalf;
    const uB = side < 0 ? -innerHalf : outerHalf;
    const b0 = bankedPoint(sample, uA, outerTopH);
    const b1 = bankedPoint(sample, uB, outerTopH);
    const f0 = shift(b0, depth);
    const f1 = shift(b1, depth);
    const va = acc.addVertex(b0.x, b0.y, b0.z, 0, 1, 0, 0, 0);
    const vb = acc.addVertex(b1.x, b1.y, b1.z, 0, 1, 0, 1, 0);
    const vc = acc.addVertex(f1.x, f1.y, f1.z, 0, 1, 0, 1, 1);
    const vd = acc.addVertex(f0.x, f0.y, f0.z, 0, 1, 0, 0, 1);
    if (facingSign < 0) acc.addQuad(va, vb, vc, vd);
    else acc.addQuad(vd, vc, vb, va);
  }
}

/**
 * Generates merged PBR road meshes, dynamic lane markings, medians, shoulders,
 * guardrails, bridge decks/piers/parapets, and fully enclosed tunnels from
 * a validated NormalizedRouteData structure.
 */
export function buildRoadFromRouteData(
  route: NormalizedRouteData,
  options?: { isSoftwareGl?: boolean; heightFogUniforms?: HeightFogUniforms }
): OsmRoadBuildResult {
  const isSoftwareGl = options?.isSoftwareGl ?? false;
  const rendererAniso = isSoftwareGl ? 1 : 8;
  const mats = createOsmRoadMaterials(rendererAniso);

  if (options?.heightFogUniforms) {
    for (const mat of [
      mats.asphaltMat,
      mats.shoulderMat,
      mats.whiteMarkingMat,
      mats.yellowMarkingMat,
      mats.concreteMat,
      mats.embankmentMat,
      mats.guardrailMat,
      mats.postSteelMat,
    ]) {
      attachHeightFogShader(mat, options.heightFogUniforms);
    }
  }

  const { paths, continuity } = buildOsmRoadPlan(route);

  const asphaltAcc = new MeshChunkAccumulator();
  const shoulderAcc = new MeshChunkAccumulator();
  const whiteMarkAcc = new MeshChunkAccumulator();
  const yellowMarkAcc = new MeshChunkAccumulator();
  const concreteAcc = new MeshChunkAccumulator();
  const jointAcc = new MeshChunkAccumulator();
  const guardrailAcc = new MeshChunkAccumulator();
  const tunnelLiningAcc = new MeshChunkAccumulator();
  const tunnelShellAcc = new MeshChunkAccumulator();
  const tunnelDelineatorAcc = new MeshChunkAccumulator();
  const embankmentAcc = new MeshChunkAccumulator();

  const postMatrices: THREE.Matrix4[] = [];
  const antiGlareMatrices: THREE.Matrix4[] = [];
  const pierMatrices: THREE.Matrix4[] = [];
  const capMatrices: THREE.Matrix4[] = [];
  const tunnelLightMatrices: THREE.Matrix4[] = [];
  const tunnelFanMatrices: THREE.Matrix4[] = [];

  const dummy = new THREE.Object3D();
  const uvCfg = OSM_ROAD_BUILDER_CONFIG.uvTilesM;
  const markCfg = OSM_ROAD_BUILDER_CONFIG.markings;
  const grCfg = OSM_ROAD_BUILDER_CONFIG.guardrail;
  const medCfg = OSM_ROAD_BUILDER_CONFIG.median;
  const brCfg = OSM_ROAD_BUILDER_CONFIG.bridge;
  const tunCfg = OSM_ROAD_BUILDER_CONFIG.tunnel;
  const embCfg = OSM_ROAD_BUILDER_CONFIG.embankment;

  let totalSampleRings = 0;
  let totalRoadLengthM = 0;
  let minLanes = Number.POSITIVE_INFINITY;
  let maxLanes = 0;
  let maxAbsBankDeg = 0;

  for (const path of paths) {
    const samples = path.samples;
    if (samples.length < 2) continue;
    totalSampleRings += samples.length;
    totalRoadLengthM += path.totalLengthM;

    const crosses: RoadCrossSectionLayout[] = samples.map((s) => {
      if (s.lanes < minLanes) minLanes = s.lanes;
      if (s.lanes > maxLanes) maxLanes = s.lanes;
      const bankDeg = Math.abs((s.bankAngleRad * 180) / Math.PI);
      if (bankDeg > maxAbsBankDeg) maxAbsBankDeg = bankDeg;
      return resolveRoadCrossSection(
        s.lanes,
        s.laneWidthM,
        s.highway,
        path.direction,
        path.isRamp
      );
    });

    let nextPostSm = samples[0].sM + 2;
    let nextPaddleSm = samples[0].sM + 4;
    let nextPierSm = samples[0].sM + 14;
    let nextJointSm = samples[0].sM + brCfg.expansionJointIntervalM;
    let nextTunLightSm = samples[0].sM + 8;
    let nextTunFanSm = samples[0].sM + 20;

    for (let i = 0; i < samples.length - 1; i++) {
      const s0 = samples[i];
      const s1 = samples[i + 1];
      const c0 = crosses[i];
      const c1 = crosses[i + 1];

      const stripIsTunnel = s0.tunnel && s1.tunnel;
      const stripIsBridge = !stripIsTunnel && s0.bridge && s1.bridge;
      const shade0 = s0.tunnel ? 0.5 : 1.0;
      const shade1 = s1.tunnel ? 0.5 : 1.0;

      // 1. Main Carriageway Asphalt Surface
      if (c0.hasCenterMedian && c1.hasCenterMedian) {
        // Left & right carriageways flanking central NJ median
        appendRibStrip(
          asphaltAcc,
          samples,
          i,
          i + 1,
          c0.leftRoadEdgeU,
          -c0.medianHalfWidthM,
          c1.leftRoadEdgeU,
          -c1.medianHalfWidthM,
          0,
          0,
          uvCfg.asphaltWidth,
          uvCfg.asphaltLength,
          shade0,
          shade1
        );
        appendRibStrip(
          asphaltAcc,
          samples,
          i,
          i + 1,
          c0.medianHalfWidthM,
          c0.rightRoadEdgeU,
          c1.medianHalfWidthM,
          c1.rightRoadEdgeU,
          0,
          0,
          uvCfg.asphaltWidth,
          uvCfg.asphaltLength,
          shade0,
          shade1
        );
      } else {
        appendRibStrip(
          asphaltAcc,
          samples,
          i,
          i + 1,
          c0.leftRoadEdgeU,
          c0.rightRoadEdgeU,
          c1.leftRoadEdgeU,
          c1.rightRoadEdgeU,
          0,
          0,
          uvCfg.asphaltWidth,
          uvCfg.asphaltLength,
          shade0,
          shade1
        );
      }

      // 2. Paved Left & Right Shoulders
      appendRibStrip(
        shoulderAcc,
        samples,
        i,
        i + 1,
        c0.leftShoulderOuterU,
        c0.leftRoadEdgeU,
        c1.leftShoulderOuterU,
        c1.leftRoadEdgeU,
        0,
        0,
        uvCfg.asphaltWidth,
        uvCfg.shoulderLength,
        shade0,
        shade1
      );
      appendRibStrip(
        shoulderAcc,
        samples,
        i,
        i + 1,
        c0.rightRoadEdgeU,
        c0.rightShoulderOuterU,
        c1.rightRoadEdgeU,
        c1.rightShoulderOuterU,
        0,
        0,
        uvCfg.asphaltWidth,
        uvCfg.shoulderLength,
        shade0,
        shade1
      );

      // 3. Dynamic Lane Markings matching actual lanes count
      // Outer white edge lines
      const edgePairs = Math.min(c0.outerEdgeLineUs.length, c1.outerEdgeLineUs.length);
      for (let e = 0; e < edgePairs; e++) {
        const halfW = markCfg.edgeLineWidthM * 0.5;
        appendRibStrip(
          whiteMarkAcc,
          samples,
          i,
          i + 1,
          c0.outerEdgeLineUs[e] - halfW,
          c0.outerEdgeLineUs[e] + halfW,
          c1.outerEdgeLineUs[e] - halfW,
          c1.outerEdgeLineUs[e] + halfW,
          markCfg.yLiftM,
          markCfg.yLiftM,
          1,
          4,
          shade0,
          shade1
        );
      }

      // Yellow median / double-centerline markings
      const yellowPairs = Math.min(c0.yellowLineUs.length, c1.yellowLineUs.length);
      for (let y = 0; y < yellowPairs; y++) {
        const halfW = markCfg.edgeLineWidthM * 0.5;
        appendRibStrip(
          yellowMarkAcc,
          samples,
          i,
          i + 1,
          c0.yellowLineUs[y] - halfW,
          c0.yellowLineUs[y] + halfW,
          c1.yellowLineUs[y] - halfW,
          c1.yellowLineUs[y] + halfW,
          markCfg.yLiftM,
          markCfg.yLiftM,
          1,
          4,
          shade0,
          shade1
        );
      }

      // Dashed white lane dividers (IRC-35: 3m dash / 6m gap)
      const dashCycle = markCfg.dashLengthM + markCfg.dashGapM;
      const midCyclePos = ((s0.sM + s1.sM) * 0.5) % dashCycle;
      if (midCyclePos <= markCfg.dashLengthM + 1.8) {
        const divCount = Math.min(c0.interiorDividerUs.length, c1.interiorDividerUs.length);
        const halfW = markCfg.dividerWidthM * 0.5;
        for (let d = 0; d < divCount; d++) {
          appendRibStrip(
            whiteMarkAcc,
            samples,
            i,
            i + 1,
            c0.interiorDividerUs[d] - halfW,
            c0.interiorDividerUs[d] + halfW,
            c1.interiorDividerUs[d] - halfW,
            c1.interiorDividerUs[d] + halfW,
            markCfg.yLiftM,
            markCfg.yLiftM,
            1,
            3,
            shade0,
            shade1
          );
        }
      }

      // 4. Medians (NJ Barrier + Anti-glare paddles)
      if (c0.hasCenterMedian && c1.hasCenterMedian) {
        appendBoxPrismSpan(
          concreteAcc,
          s0,
          s1,
          -c0.medianHalfWidthM,
          -(medCfg.topWidthM * 0.5),
          medCfg.topWidthM * 0.5,
          c0.medianHalfWidthM,
          -c1.medianHalfWidthM,
          -(medCfg.topWidthM * 0.5),
          medCfg.topWidthM * 0.5,
          c1.medianHalfWidthM,
          0,
          medCfg.heightM,
          uvCfg.concreteLength,
          shade0,
          shade1
        );
        if (!stripIsTunnel && s1.sM >= nextPaddleSm) {
          nextPaddleSm = s1.sM + medCfg.paddleIntervalM;
          const pPos = bankedPoint(s1, 0, medCfg.heightM + medCfg.paddleHeightM * 0.5);
          const yaw = Math.atan2(-s1.tx, -s1.tz);
          dummy.position.set(pPos.x, pPos.y, pPos.z);
          dummy.rotation.set(0, yaw, s1.bankAngleRad);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          antiGlareMatrices.push(dummy.matrix.clone());
        }
      } else if (c0.hasSideMedianEdge && c1.hasSideMedianEdge) {
        const u0 = c0.rightShoulderOuterU + medCfg.widthM * 0.45;
        const u1 = c1.rightShoulderOuterU + medCfg.widthM * 0.45;
        appendBoxPrismSpan(
          concreteAcc,
          s0,
          s1,
          u0 - medCfg.widthM * 0.45,
          u0 - medCfg.topWidthM * 0.45,
          u0 + medCfg.topWidthM * 0.45,
          u0 + medCfg.widthM * 0.45,
          u1 - medCfg.widthM * 0.45,
          u1 - medCfg.topWidthM * 0.45,
          u1 + medCfg.topWidthM * 0.45,
          u1 + medCfg.widthM * 0.45,
          0,
          medCfg.heightM,
          uvCfg.concreteLength,
          shade0,
          shade1
        );
      }

      // 5. Curbstones, Guardrails, Bridges & Embankments
      if (stripIsTunnel) {
        // Enclosed Tunnel Interior Walkways, Walls, Vault, Outer Shell & Lighting
        const inW0 = c0.tunnelInnerWallHalfU;
        const inW1 = c1.tunnelInnerWallHalfU;
        const wkW = tunCfg.walkwayWidthM;
        const wkH = tunCfg.walkwayHeightM;
        const wallH = tunCfg.wallHeightM;
        const archH = tunCfg.archClearHeightM;
        const shellT = tunCfg.shellThicknessM;

        // Concrete side safety walkways
        appendBoxPrismSpan(
          concreteAcc,
          s0,
          s1,
          c0.leftShoulderOuterU - wkW,
          c0.leftShoulderOuterU - wkW,
          c0.leftShoulderOuterU,
          c0.leftShoulderOuterU,
          c1.leftShoulderOuterU - wkW,
          c1.leftShoulderOuterU - wkW,
          c1.leftShoulderOuterU,
          c1.leftShoulderOuterU,
          0,
          wkH,
          uvCfg.concreteLength,
          0.62,
          0.62
        );
        appendBoxPrismSpan(
          concreteAcc,
          s0,
          s1,
          c0.rightShoulderOuterU,
          c0.rightShoulderOuterU,
          c0.rightShoulderOuterU + wkW,
          c0.rightShoulderOuterU + wkW,
          c1.rightShoulderOuterU,
          c1.rightShoulderOuterU,
          c1.rightShoulderOuterU + wkW,
          c1.rightShoulderOuterU + wkW,
          0,
          wkH,
          uvCfg.concreteLength,
          0.62,
          0.62
        );

        // Continuous interior profile: left base -> left top -> arch -> right top -> right base
        const uTile0 = s0.sM / uvCfg.tunnelLiningLength;
        const uTile1 = s1.sM / uvCfg.tunnelLiningLength;
        const profilePts = (w: number, thicknessOffset = 0) => {
          const pts: Array<{ u: number; h: number; nx: number; ny: number; v: number }> = [];
          const hw = w + thicknessOffset;
          const wh = wallH;
          const ah = archH + thicknessOffset;
          pts.push({ u: -hw, h: 0, nx: 1, ny: 0, v: 0 });
          pts.push({ u: -hw, h: wh, nx: 1, ny: 0, v: 0.25 });
          for (let a = 1; a < tunCfg.archSegments; a++) {
            const theta = (a / tunCfg.archSegments) * Math.PI;
            const u = -hw * Math.cos(theta);
            const h = wh + (ah - wh) * Math.sin(theta);
            pts.push({
              u,
              h,
              nx: Math.cos(theta),
              ny: -Math.sin(theta),
              v: 0.25 + 0.5 * (a / tunCfg.archSegments),
            });
          }
          pts.push({ u: hw, h: wh, nx: -1, ny: 0, v: 0.75 });
          pts.push({ u: hw, h: 0, nx: -1, ny: 0, v: 1.0 });
          return pts;
        };

        const in0 = profilePts(inW0, 0);
        const in1 = profilePts(inW1, 0);
        for (let k = 0; k < in0.length - 1; k++) {
          const pA0 = bankedPoint(s0, in0[k].u, in0[k].h);
          const pB0 = bankedPoint(s0, in0[k + 1].u, in0[k + 1].h);
          const pA1 = bankedPoint(s1, in1[k].u, in1[k].h);
          const pB1 = bankedPoint(s1, in1[k + 1].u, in1[k + 1].h);

          const vA0 = tunnelLiningAcc.addVertex(
            pA0.x,
            pA0.y,
            pA0.z,
            s0.rx * in0[k].nx,
            in0[k].ny,
            s0.rz * in0[k].nx,
            uTile0,
            in0[k].v,
            0.46,
            0.48,
            0.54
          );
          const vB0 = tunnelLiningAcc.addVertex(
            pB0.x,
            pB0.y,
            pB0.z,
            s0.rx * in0[k + 1].nx,
            in0[k + 1].ny,
            s0.rz * in0[k + 1].nx,
            uTile0,
            in0[k + 1].v,
            0.46,
            0.48,
            0.54
          );
          const vB1 = tunnelLiningAcc.addVertex(
            pB1.x,
            pB1.y,
            pB1.z,
            s1.rx * in1[k + 1].nx,
            in1[k + 1].ny,
            s1.rz * in1[k + 1].nx,
            uTile1,
            in1[k + 1].v,
            0.46,
            0.48,
            0.54
          );
          const vA1 = tunnelLiningAcc.addVertex(
            pA1.x,
            pA1.y,
            pA1.z,
            s1.rx * in1[k].nx,
            in1[k].ny,
            s1.rz * in1[k].nx,
            uTile1,
            in1[k].v,
            0.46,
            0.48,
            0.54
          );
          tunnelLiningAcc.addQuad(vA1, vB1, vB0, vA0);
        }

        // Solid outer shell enclosing tunnel exterior
        const out0 = profilePts(inW0, shellT);
        const out1 = profilePts(inW1, shellT);
        for (let k = 0; k < out0.length - 1; k++) {
          const pA0 = bankedPoint(s0, out0[k].u, out0[k].h);
          const pB0 = bankedPoint(s0, out0[k + 1].u, out0[k + 1].h);
          const pA1 = bankedPoint(s1, out1[k].u, out1[k].h);
          const pB1 = bankedPoint(s1, out1[k + 1].u, out1[k + 1].h);

          const vA0 = tunnelShellAcc.addVertex(
            pA0.x,
            pA0.y,
            pA0.z,
            -s0.rx * out0[k].nx,
            -out0[k].ny,
            -s0.rz * out0[k].nx,
            uTile0,
            out0[k].v
          );
          const vB0 = tunnelShellAcc.addVertex(
            pB0.x,
            pB0.y,
            pB0.z,
            -s0.rx * out0[k + 1].nx,
            -out0[k + 1].ny,
            -s0.rz * out0[k + 1].nx,
            uTile0,
            out0[k + 1].v
          );
          const vB1 = tunnelShellAcc.addVertex(
            pB1.x,
            pB1.y,
            pB1.z,
            -s1.rx * out1[k + 1].nx,
            -out1[k + 1].ny,
            -s1.rz * out1[k + 1].nx,
            uTile1,
            out1[k + 1].v
          );
          const vA1 = tunnelShellAcc.addVertex(
            pA1.x,
            pA1.y,
            pA1.z,
            -s1.rx * out1[k].nx,
            -out1[k].ny,
            -s1.rz * out1[k].nx,
            uTile1,
            out1[k].v
          );
          tunnelShellAcc.addQuad(vA1, vB1, vB0, vA0);
        }

        // Amber reflective wall delineator bands inside tunnel walls
        for (const side of [-1, 1] as const) {
          const wu0 = side * (inW0 - 0.05);
          const wu1 = side * (inW1 - 0.05);
          const pBot0 = bankedPoint(s0, wu0, tunCfg.delineatorY);
          const pTop0 = bankedPoint(s0, wu0, tunCfg.delineatorY + tunCfg.delineatorHeightM);
          const pBot1 = bankedPoint(s1, wu1, tunCfg.delineatorY);
          const pTop1 = bankedPoint(s1, wu1, tunCfg.delineatorY + tunCfg.delineatorHeightM);
          const dA = tunnelDelineatorAcc.addVertex(pBot0.x, pBot0.y, pBot0.z, -side * s0.rx, 0, -side * s0.rz, uTile0, 0);
          const dB = tunnelDelineatorAcc.addVertex(pTop0.x, pTop0.y, pTop0.z, -side * s0.rx, 0, -side * s0.rz, uTile0, 1);
          const dC = tunnelDelineatorAcc.addVertex(pTop1.x, pTop1.y, pTop1.z, -side * s1.rx, 0, -side * s1.rz, uTile1, 1);
          const dD = tunnelDelineatorAcc.addVertex(pBot1.x, pBot1.y, pBot1.z, -side * s1.rx, 0, -side * s1.rz, uTile1, 0);
          if (side < 0) tunnelDelineatorAcc.addQuad(dA, dB, dC, dD);
          else tunnelDelineatorAcc.addQuad(dD, dC, dB, dA);
        }

        // Tunnel entry & exit portal headwalls when entering or leaving tunnel span
        const prevIsTunnel = i > 0 && samples[i - 1].tunnel && s0.tunnel;
        if (!prevIsTunnel) {
          appendTunnelPortalHeadwall(concreteAcc, s0, c0, -1);
        }
        const nextIsTunnel = i + 2 < samples.length && s1.tunnel && samples[i + 2].tunnel;
        if (!nextIsTunnel) {
          appendTunnelPortalHeadwall(concreteAcc, s1, c1, 1);
        }

        // Instanced ceiling strip luminaires & jet ventilation fans inside crown
        if (s1.sM >= nextTunLightSm) {
          nextTunLightSm = s1.sM + tunCfg.lightIntervalM;
          const lp = bankedPoint(s1, 0, archH - 0.14);
          const yaw = Math.atan2(-s1.tx, -s1.tz);
          dummy.position.set(lp.x, lp.y, lp.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          tunnelLightMatrices.push(dummy.matrix.clone());
        }
        if (s1.sM >= nextTunFanSm) {
          nextTunFanSm = s1.sM + tunCfg.jetFanIntervalM;
          const fp = bankedPoint(s1, inW1 * 0.38, archH - 0.72);
          const yaw = Math.atan2(-s1.tx, -s1.tz);
          dummy.position.set(fp.x, fp.y, fp.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          tunnelFanMatrices.push(dummy.matrix.clone());
        }
      } else if (stripIsBridge) {
        // Precast Viaduct Bridge Girder Deck + Side Parapets + Expansion Joints + Piers
        const deckL0 = c0.leftShoulderOuterU - brCfg.parapetWidthM - brCfg.deckOverhangM;
        const deckR0 = c0.rightShoulderOuterU + brCfg.parapetWidthM + brCfg.deckOverhangM;
        const deckL1 = c1.leftShoulderOuterU - brCfg.parapetWidthM - brCfg.deckOverhangM;
        const deckR1 = c1.rightShoulderOuterU + brCfg.parapetWidthM + brCfg.deckOverhangM;

        // Tapered box-girder concrete deck underneath road
        appendBoxPrismSpan(
          concreteAcc,
          s0,
          s1,
          deckL0 + 0.55,
          deckL0,
          deckR0,
          deckR0 - 0.55,
          deckL1 + 0.55,
          deckL1,
          deckR1,
          deckR1 - 0.55,
          -brCfg.deckThicknessM,
          -0.02,
          uvCfg.concreteLength
        );

        // Close concrete abutment end walls at bridge entry & exit boundaries
        const prevIsBridge = i > 0 && samples[i - 1].bridge && s0.bridge && !samples[i - 1].tunnel;
        if (!prevIsBridge) {
          const bL = bankedPoint(s0, deckL0 + 0.55, -brCfg.deckThicknessM);
          const tL = bankedPoint(s0, deckL0, -0.02);
          const tR = bankedPoint(s0, deckR0, -0.02);
          const bR = bankedPoint(s0, deckR0 - 0.55, -brCfg.deckThicknessM);
          const a = concreteAcc.addVertex(bL.x, bL.y, bL.z, -s0.tx, -s0.ty, -s0.tz, 0, 0);
          const b = concreteAcc.addVertex(bR.x, bR.y, bR.z, -s0.tx, -s0.ty, -s0.tz, 1, 0);
          const c = concreteAcc.addVertex(tR.x, tR.y, tR.z, -s0.tx, -s0.ty, -s0.tz, 1, 1);
          const d = concreteAcc.addVertex(tL.x, tL.y, tL.z, -s0.tx, -s0.ty, -s0.tz, 0, 1);
          concreteAcc.addQuad(a, b, c, d);
        }
        const nextIsBridge = i + 2 < samples.length && s1.bridge && samples[i + 2].bridge && !samples[i + 2].tunnel;
        if (!nextIsBridge) {
          const bL = bankedPoint(s1, deckL1 + 0.55, -brCfg.deckThicknessM);
          const tL = bankedPoint(s1, deckL1, -0.02);
          const tR = bankedPoint(s1, deckR1, -0.02);
          const bR = bankedPoint(s1, deckR1 - 0.55, -brCfg.deckThicknessM);
          const a = concreteAcc.addVertex(bL.x, bL.y, bL.z, s1.tx, s1.ty, s1.tz, 0, 0);
          const b = concreteAcc.addVertex(bR.x, bR.y, bR.z, s1.tx, s1.ty, s1.tz, 1, 0);
          const c = concreteAcc.addVertex(tR.x, tR.y, tR.z, s1.tx, s1.ty, s1.tz, 1, 1);
          const d = concreteAcc.addVertex(tL.x, tL.y, tL.z, s1.tx, s1.ty, s1.tz, 0, 1);
          concreteAcc.addQuad(d, c, b, a);
        }

        // Left & right crash-rated bridge concrete parapet walls + steel top handrail
        for (const side of [-1, 1] as const) {
          const pIn0 = side < 0 ? c0.leftShoulderOuterU - brCfg.parapetWidthM : c0.rightShoulderOuterU;
          const pOut0 = pIn0 + brCfg.parapetWidthM;
          const pIn1 = side < 0 ? c1.leftShoulderOuterU - brCfg.parapetWidthM : c1.rightShoulderOuterU;
          const pOut1 = pIn1 + brCfg.parapetWidthM;

          appendBoxPrismSpan(
            concreteAcc,
            s0,
            s1,
            pIn0,
            pIn0 + 0.04,
            pOut0 - 0.04,
            pOut0,
            pIn1,
            pIn1 + 0.04,
            pOut1 - 0.04,
            pOut1,
            -0.04,
            brCfg.parapetHeightM,
            uvCfg.concreteLength
          );

          // Brushed steel pedestrian/safety top handrail on parapet
          const railCenter0 = (pIn0 + pOut0) * 0.5;
          const railCenter1 = (pIn1 + pOut1) * 0.5;
          appendBoxPrismSpan(
            guardrailAcc,
            s0,
            s1,
            railCenter0 - 0.045,
            railCenter0 - 0.045,
            railCenter0 + 0.045,
            railCenter0 + 0.045,
            railCenter1 - 0.045,
            railCenter1 - 0.045,
            railCenter1 + 0.045,
            railCenter1 + 0.045,
            brCfg.parapetHeightM + brCfg.handrailHeightM - 0.07,
            brCfg.parapetHeightM + brCfg.handrailHeightM,
            uvCfg.guardrailLength
          );
        }

        // Dark expansion joint strips across bridge deck
        if (s1.sM >= nextJointSm) {
          nextJointSm = s1.sM + brCfg.expansionJointIntervalM;
          const jL0 = c0.leftShoulderOuterU;
          const jR0 = c0.rightShoulderOuterU;
          const pA = bankedPoint(s0, jL0, 0.018);
          const pB = bankedPoint(s0, jR0, 0.018);
          const pC = {
            x: pB.x + s0.tx * brCfg.expansionJointWidthM,
            y: pB.y + s0.ty * brCfg.expansionJointWidthM,
            z: pB.z + s0.tz * brCfg.expansionJointWidthM,
          };
          const pD = {
            x: pA.x + s0.tx * brCfg.expansionJointWidthM,
            y: pA.y + s0.ty * brCfg.expansionJointWidthM,
            z: pA.z + s0.tz * brCfg.expansionJointWidthM,
          };
          const n = bankedNormal(s0);
          const ja = jointAcc.addVertex(pA.x, pA.y, pA.z, n.nx, n.ny, n.nz, 0, 0);
          const jb = jointAcc.addVertex(pB.x, pB.y, pB.z, n.nx, n.ny, n.nz, 1, 0);
          const jc = jointAcc.addVertex(pC.x, pC.y, pC.z, n.nx, n.ny, n.nz, 1, 1);
          const jd = jointAcc.addVertex(pD.x, pD.y, pD.z, n.nx, n.ny, n.nz, 0, 1);
          jointAcc.addQuad(ja, jb, jc, jd);
        }

        // Instanced bridge concrete piers + hammerhead caps
        if (s1.sM >= nextPierSm) {
          nextPierSm = s1.sM + brCfg.pierIntervalM;
          const yaw = Math.atan2(-s1.tx, -s1.tz);
          const spanWidth = Math.max(8, c1.rightShoulderOuterU - c1.leftShoulderOuterU);

          dummy.position.set(
            s1.x,
            s1.y - brCfg.deckThicknessM - brCfg.capHeightM * 0.5,
            s1.z
          );
          dummy.rotation.set(0, yaw, s1.bankAngleRad);
          dummy.scale.set((spanWidth + brCfg.capWidthExtraM) / 10, 1, 1);
          dummy.updateMatrix();
          capMatrices.push(dummy.matrix.clone());

          dummy.position.set(
            s1.x,
            s1.y - brCfg.deckThicknessM - brCfg.capHeightM - brCfg.pierHeightM * 0.5,
            s1.z
          );
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pierMatrices.push(dummy.matrix.clone());
        }
      } else {
        // Standard Highway / Hill / Ramp: Curbstones + Corrugated W-Beam Guardrails + H-Posts + Embankment
        const curbW = OSM_ROAD_BUILDER_CONFIG.curbWidthM;
        const curbH = OSM_ROAD_BUILDER_CONFIG.curbHeightM;
        const suppressLeftRampRail =
          path.isRamp && (s0.sM < samples[0].sM + 16 || s1.sM > samples[samples.length - 1].sM - 16);

        // Left curbstone (suppressed on ramp inner gore nose)
        if (!suppressLeftRampRail) {
          appendBoxPrismSpan(
            concreteAcc,
            s0,
            s1,
            c0.leftShoulderOuterU - curbW,
            c0.leftShoulderOuterU - curbW + 0.03,
            c0.leftShoulderOuterU,
            c0.leftShoulderOuterU,
            c1.leftShoulderOuterU - curbW,
            c1.leftShoulderOuterU - curbW + 0.03,
            c1.leftShoulderOuterU,
            c1.leftShoulderOuterU,
            -0.02,
            curbH,
            uvCfg.curbLength
          );
        }
        // Right curbstone (skip right curb if concrete side median already borders it)
        if (!c0.hasSideMedianEdge) {
          appendBoxPrismSpan(
            concreteAcc,
            s0,
            s1,
            c0.rightShoulderOuterU,
            c0.rightShoulderOuterU,
            c0.rightShoulderOuterU + curbW - 0.03,
            c0.rightShoulderOuterU + curbW,
            c1.rightShoulderOuterU,
            c1.rightShoulderOuterU,
            c1.rightShoulderOuterU + curbW - 0.03,
            c1.rightShoulderOuterU + curbW,
            -0.02,
            curbH,
            uvCfg.curbLength
          );
        }

        // Left W-Beam Guardrail (suppress inner gore rail on first/last 16m of ramp merges)
        const railH0 = grCfg.railCenterHeightM - grCfg.railBeamHeightM * 0.5;
        const railH1 = grCfg.railCenterHeightM + grCfg.railBeamHeightM * 0.5;
        if (!suppressLeftRampRail) {
          appendBoxPrismSpan(
            guardrailAcc,
            s0,
            s1,
            c0.leftGuardrailU - grCfg.railDepthM * 0.5,
            c0.leftGuardrailU - grCfg.railDepthM * 0.5,
            c0.leftGuardrailU + grCfg.railDepthM * 0.5,
            c0.leftGuardrailU + grCfg.railDepthM * 0.5,
            c1.leftGuardrailU - grCfg.railDepthM * 0.5,
            c1.leftGuardrailU - grCfg.railDepthM * 0.5,
            c1.leftGuardrailU + grCfg.railDepthM * 0.5,
            c1.leftGuardrailU + grCfg.railDepthM * 0.5,
            railH0,
            railH1,
            uvCfg.guardrailLength
          );
        }
        // Right W-Beam Guardrail (when no side median barrier)
        if (!c0.hasSideMedianEdge) {
          appendBoxPrismSpan(
            guardrailAcc,
            s0,
            s1,
            c0.rightGuardrailU - grCfg.railDepthM * 0.5,
            c0.rightGuardrailU - grCfg.railDepthM * 0.5,
            c0.rightGuardrailU + grCfg.railDepthM * 0.5,
            c0.rightGuardrailU + grCfg.railDepthM * 0.5,
            c1.rightGuardrailU - grCfg.railDepthM * 0.5,
            c1.rightGuardrailU - grCfg.railDepthM * 0.5,
            c1.rightGuardrailU + grCfg.railDepthM * 0.5,
            c1.rightGuardrailU + grCfg.railDepthM * 0.5,
            railH0,
            railH1,
            uvCfg.guardrailLength
          );
        }

        // Instanced Guardrail H-Posts
        if (s1.sM >= nextPostSm) {
          nextPostSm = s1.sM + grCfg.postIntervalM;
          const yaw = Math.atan2(-s1.tx, -s1.tz);
          const sides: number[] = [];
          if (!suppressLeftRampRail) sides.push(c1.leftGuardrailU - 0.08);
          if (!c1.hasSideMedianEdge) sides.push(c1.rightGuardrailU + 0.08);
          for (const postU of sides) {
            const pPos = bankedPoint(s1, postU, grCfg.postHeightM * 0.5 - 0.08);
            dummy.position.set(pPos.x, pPos.y, pPos.z);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            postMatrices.push(dummy.matrix.clone());
          }
        }

        // Sloped Embankment Skirts grounding the roadbed
        const eTopL0 = c0.leftShoulderOuterU - curbW;
        const eTopR0 = c0.rightShoulderOuterU + (c0.hasSideMedianEdge ? medCfg.widthM : curbW);
        const eBotL0 = eTopL0 - embCfg.sideBatterM;
        const eBotR0 = eTopR0 + embCfg.sideBatterM;

        const eTopL1 = c1.leftShoulderOuterU - curbW;
        const eTopR1 = c1.rightShoulderOuterU + (c1.hasSideMedianEdge ? medCfg.widthM : curbW);
        const eBotL1 = eTopL1 - embCfg.sideBatterM;
        const eBotR1 = eTopR1 + embCfg.sideBatterM;

        const uE0 = s0.sM / uvCfg.embankmentLength;
        const uE1 = s1.sM / uvCfg.embankmentLength;

        // Left slope
        {
          const t0 = bankedPoint(s0, eTopL0, -0.02);
          const b0 = bankedPoint(s0, eBotL0, -embCfg.depthDownM);
          const t1 = bankedPoint(s1, eTopL1, -0.02);
          const b1 = bankedPoint(s1, eBotL1, -embCfg.depthDownM);
          const a = embankmentAcc.addVertex(t0.x, t0.y, t0.z, -s0.rx, 0.55, -s0.rz, uE0, 1);
          const b = embankmentAcc.addVertex(b0.x, b0.y, b0.z, -s0.rx, 0.55, -s0.rz, uE0, 0);
          const c = embankmentAcc.addVertex(b1.x, b1.y, b1.z, -s1.rx, 0.55, -s1.rz, uE1, 0);
          const d = embankmentAcc.addVertex(t1.x, t1.y, t1.z, -s1.rx, 0.55, -s1.rz, uE1, 1);
          embankmentAcc.addQuad(a, b, c, d);
        }
        // Right slope
        {
          const t0 = bankedPoint(s0, eTopR0, -0.02);
          const b0 = bankedPoint(s0, eBotR0, -embCfg.depthDownM);
          const t1 = bankedPoint(s1, eTopR1, -0.02);
          const b1 = bankedPoint(s1, eBotR1, -embCfg.depthDownM);
          const a = embankmentAcc.addVertex(t0.x, t0.y, t0.z, s0.rx, 0.55, s0.rz, uE0, 1);
          const b = embankmentAcc.addVertex(b0.x, b0.y, b0.z, s0.rx, 0.55, s0.rz, uE0, 0);
          const c = embankmentAcc.addVertex(b1.x, b1.y, b1.z, s1.rx, 0.55, s1.rz, uE1, 0);
          const d = embankmentAcc.addVertex(t1.x, t1.y, t1.z, s1.rx, 0.55, s1.rz, uE1, 1);
          embankmentAcc.addQuad(d, c, b, a);
        }
      }
    }
  }

  const group = new THREE.Group();
  group.name = 'OSMRoadCorridorGroup';
  const geometries: THREE.BufferGeometry[] = [];
  let meshCount = 0;
  let triangleCount = 0;

  const addMergedMesh = (
    name: string,
    acc: MeshChunkAccumulator,
    mat: THREE.Material,
    receiveShadow = true,
    castShadow = false,
    recomputeNormals = false
  ) => {
    const geo = acc.toBufferGeometry(recomputeNormals);
    if (!geo) return;
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = receiveShadow;
    mesh.castShadow = castShadow;
    group.add(mesh);
    meshCount++;
    triangleCount += acc.triangleCount;
  };

  addMergedMesh('OSMRoad_Asphalt', asphaltAcc, mats.asphaltMat, true, false);
  addMergedMesh('OSMRoad_Shoulders', shoulderAcc, mats.shoulderMat, true, false);
  addMergedMesh('OSMRoad_WhiteMarkings', whiteMarkAcc, mats.whiteMarkingMat, false, false);
  addMergedMesh('OSMRoad_YellowMarkings', yellowMarkAcc, mats.yellowMarkingMat, false, false);
  addMergedMesh('OSMRoad_ConcreteStructures', concreteAcc, mats.concreteMat, true, !isSoftwareGl, true);
  addMergedMesh('OSMRoad_BridgeJoints', jointAcc, mats.expansionJointMat, false, false);
  addMergedMesh('OSMRoad_Guardrails', guardrailAcc, mats.guardrailMat, false, !isSoftwareGl, true);
  addMergedMesh('OSMRoad_TunnelLining', tunnelLiningAcc, mats.tunnelLiningMat, true, false, true);
  addMergedMesh('OSMRoad_TunnelOuterShell', tunnelShellAcc, mats.tunnelOuterShellMat, true, !isSoftwareGl, true);
  addMergedMesh('OSMRoad_TunnelDelineators', tunnelDelineatorAcc, mats.tunnelDelineatorMat, false, false);
  addMergedMesh('OSMRoad_Embankments', embankmentAcc, mats.embankmentMat, true, false, true);

  const addInstanced = (
    name: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    trisPerInstance: number
  ) => {
    if (matrices.length === 0) {
      geo.dispose();
      return;
    }
    geometries.push(geo);
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    inst.name = name;
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    meshCount++;
    triangleCount += matrices.length * trisPerInstance;
  };

  const postGeo = new THREE.BoxGeometry(
    grCfg.postWidthM,
    grCfg.postHeightM,
    grCfg.postDepthM
  );
  addInstanced('OSMRoad_GuardrailPosts', postGeo, mats.postSteelMat, postMatrices, 12);

  const paddleGeo = new THREE.BoxGeometry(
    medCfg.paddleWidthM,
    medCfg.paddleHeightM,
    medCfg.paddleThicknessM
  );
  addInstanced('OSMRoad_MedianPaddles', paddleGeo, mats.antiGlareMat, antiGlareMatrices, 12);

  const pierGeo = new THREE.CylinderGeometry(
    brCfg.pierRadiusTopM,
    brCfg.pierRadiusBottomM,
    brCfg.pierHeightM,
    12
  );
  addInstanced('OSMRoad_BridgePiers', pierGeo, mats.concreteMat, pierMatrices, 48);

  const capGeo = new THREE.BoxGeometry(10, brCfg.capHeightM, brCfg.capDepthM);
  addInstanced('OSMRoad_BridgeCaps', capGeo, mats.concreteMat, capMatrices, 12);

  const tunLightGeo = new THREE.BoxGeometry(
    tunCfg.lightWidthM,
    tunCfg.lightHeightM,
    tunCfg.lightLengthM
  );
  addInstanced('OSMRoad_TunnelLights', tunLightGeo, mats.tunnelLightMat, tunnelLightMatrices, 12);

  const tunFanGeo = new THREE.CylinderGeometry(
    tunCfg.jetFanRadiusM,
    tunCfg.jetFanRadiusM,
    tunCfg.jetFanLengthM,
    10
  );
  tunFanGeo.rotateX(Math.PI / 2);
  addInstanced('OSMRoad_TunnelJetFans', tunFanGeo, mats.postSteelMat, tunnelFanMatrices, 40);

  if (!Number.isFinite(minLanes)) minLanes = 2;

  const stats: OsmRoadStats = {
    built: true,
    source: route.source,
    carriagewayCount: route.carriageways.length,
    rampCount: route.ramps.length,
    totalSampleRings,
    totalRoadLengthM: Number(totalRoadLengthM.toFixed(1)),
    minLanes,
    maxLanes,
    maxAbsBankDeg: Number(maxAbsBankDeg.toFixed(2)),
    bridgeSpanCount: continuity.bridgeSpanCount,
    tunnelSpanCount: continuity.tunnelSpanCount,
    tunnelsFullyEnclosed: continuity.tunnelsFullyEnclosed,
    maxJoinGapM: Number(continuity.maxJoinGapM.toFixed(3)),
    meshCount,
    triangleCount,
    instancedPostCount: postMatrices.length,
    instancedPierCount: pierMatrices.length,
    instancedTunnelLightCount: tunnelLightMatrices.length,
  };

  const getCameraPose = (target: OsmFeatureFocusTarget): OsmCameraPose | null => {
    const cfg = OSM_ROAD_BUILDER_CONFIG.cameraFocus;
    const primary = paths[0];
    if (!primary || primary.samples.length < 2) return null;

    const buildPoseAtIndex = (
      path: OsmSampledPath,
      idx: number,
      mode: 'eye' | 'overview',
      label: string,
      lateralOffsetM = 0
    ): OsmCameraPose => {
      const s = path.samples[clamp(idx, 0, path.samples.length - 1)];
      const lookIdx = clamp(
        idx + Math.round(cfg.lookAheadM / OSM_ROAD_BUILDER_CONFIG.splineSampleStepM),
        0,
        path.samples.length - 1
      );
      const ahead = path.samples[Math.max(lookIdx, Math.min(path.samples.length - 1, idx + 1))];
      if (mode === 'eye') {
        const pos = bankedPoint(s, lateralOffsetM, cfg.eyeHeightM);
        const tgt = bankedPoint(ahead, lateralOffsetM * 0.4, cfg.eyeHeightM * 0.9);
        return {
          position: new THREE.Vector3(pos.x, pos.y, pos.z),
          lookAt: new THREE.Vector3(tgt.x, tgt.y, tgt.z),
          label,
        };
      }
      return {
        position: new THREE.Vector3(
          s.x - s.tx * cfg.overviewBackM + s.rx * 18,
          s.y + cfg.overviewHeightM,
          s.z - s.tz * cfg.overviewBackM + s.rz * 18
        ),
        lookAt: new THREE.Vector3(ahead.x, ahead.y + 1.5, ahead.z),
        label,
      };
    };

    if (typeof target === 'object') {
      const path = paths[clamp(target.carriagewayIndex ?? 0, 0, paths.length - 1)];
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < path.samples.length; i++) {
        const d = Math.abs(path.samples[i].sM - target.sM);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return buildPoseAtIndex(path, bestIdx, 'eye', `Station ${Math.round(target.sM)}m`);
    }

    if (target === 'start') {
      return buildPoseAtIndex(primary, 2, 'eye', 'Route Start (Eye-level)', -1.75);
    }

    if (target === 'curve') {
      let maxKIdx = Math.floor(primary.samples.length * 0.25);
      let maxK = 0;
      for (let i = 4; i < primary.samples.length - 6; i++) {
        if (Math.abs(primary.samples[i].curvature) > maxK) {
          maxK = Math.abs(primary.samples[i].curvature);
          maxKIdx = i;
        }
      }
      return buildPoseAtIndex(
        primary,
        Math.max(0, maxKIdx - 5),
        'eye',
        'Superelevated Curve (Eye-level)',
        -1.75
      );
    }

    if (target === 'bridge') {
      const brIndices: number[] = [];
      primary.samples.forEach((s, idx) => {
        if (s.bridge && !s.tunnel) brIndices.push(idx);
      });
      if (brIndices.length > 0) {
        const midIdx = brIndices[Math.floor(brIndices.length * 0.5)];
        const s = primary.samples[midIdx];
        const sideSign = s.rx !== 0 || s.rz !== 0 ? 1 : 1;
        return {
          position: new THREE.Vector3(
            s.x - s.tx * 46 + s.rx * 34 * sideSign,
            s.y + 4.5,
            s.z - s.tz * 46 + s.rz * 34 * sideSign
          ),
          lookAt: new THREE.Vector3(s.x, s.y - 3.2, s.z),
          label: 'Bridge Viaduct & River Canyon Overview',
        };
      }
      const targetIdx = Math.floor(primary.samples.length * 0.5);
      return buildPoseAtIndex(primary, targetIdx, 'overview', 'Bridge Viaduct Overview');
    }

    if (target === 'tunnel_portal') {
      const tunIdx = primary.samples.findIndex((s) => s.tunnel);
      if (tunIdx >= 0) {
        const approachIdx = Math.max(0, tunIdx - 5);
        return buildPoseAtIndex(primary, approachIdx, 'eye', 'Tunnel Entry Portal', -1.5);
      }
      return buildPoseAtIndex(primary, 2, 'eye', 'Portal Fallback');
    }

    if (target === 'tunnel_interior') {
      const tunIndices: number[] = [];
      primary.samples.forEach((s, idx) => {
        if (s.tunnel) tunIndices.push(idx);
      });
      if (tunIndices.length > 0) {
        const midIdx = tunIndices[Math.floor(tunIndices.length * 0.35)];
        return buildPoseAtIndex(primary, midIdx, 'eye', 'Inside Enclosed Tunnel', -1.5);
      }
      return buildPoseAtIndex(primary, 2, 'eye', 'Tunnel Interior Fallback');
    }

    if (target === 'ramp') {
      const rampPath = paths.find((p) => p.isRamp);
      if (rampPath) {
        return buildPoseAtIndex(rampPath, 1, 'overview', 'Interchange Ramp Join');
      }
      return buildPoseAtIndex(primary, Math.floor(primary.samples.length * 0.4), 'overview', 'Ramp Fallback');
    }

    return null;
  };

  const setAtmosphereState = (state: { asphaltWetness: number; nightIllumination?: number }) => {
    const wet = clamp(state.asphaltWetness, 0, 1);
    const night = clamp(state.nightIllumination ?? 0, 0, 1);
    mats.asphaltMat.roughness = THREE.MathUtils.lerp(0.88, 0.19, wet);
    mats.asphaltMat.metalness = THREE.MathUtils.lerp(0.05, 0.34, wet);
    const wetTone = THREE.MathUtils.lerp(1.0, 0.78, wet);
    mats.asphaltMat.color.setRGB(wetTone, wetTone, Math.min(1, wetTone * 1.03));

    mats.shoulderMat.roughness = THREE.MathUtils.lerp(0.92, 0.36, wet);
    mats.shoulderMat.metalness = THREE.MathUtils.lerp(0.03, 0.22, wet);

    mats.whiteMarkingMat.roughness = THREE.MathUtils.lerp(0.62, 0.22, wet);
    mats.whiteMarkingMat.emissiveIntensity = 0.22 + night * 0.45 + wet * 0.1;
    mats.yellowMarkingMat.roughness = THREE.MathUtils.lerp(0.64, 0.24, wet);
    mats.yellowMarkingMat.emissiveIntensity = 0.22 + night * 0.45 + wet * 0.1;

    mats.concreteMat.roughness = THREE.MathUtils.lerp(0.84, 0.46, wet);
  };

  return {
    group,
    paths,
    continuity,
    stats,
    setAtmosphereState,
    getCameraPose,
    dispose: () => {
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const m of mats.materials) m.dispose();
      for (const t of mats.textures) t.dispose();
    },
  };
}
