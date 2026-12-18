import * as THREE from 'three';
import { OSM_SIGN_BUILDER_CONFIG } from '../config';
import {
  OsmSampledPath,
  OsmRoadSample,
  resolveRoadCrossSection,
} from './osmRoadBuilder';
import {
  NormalizedCarriageway,
  NormalizedLandmark,
  NormalizedRamp,
  NormalizedRouteData,
  NormalizedSign,
  NormalizedToll,
} from './routeSchema';

export type OsmSignKind =
  | 'overhead_gantry'
  | 'cantilever_board'
  | 'speed_limit'
  | 'km_stone'
  | 'chevron';

export interface OsmSignDestinationRow {
  arrow: string;
  place: string;
  distanceText: string;
}

export interface OsmPlannedSign {
  id: string;
  carriagewayId: string;
  kind: OsmSignKind;
  sM: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  rz: number;
  roadWidthM: number;
  leftGuardrailU: number;
  rightGuardrailU: number;
  leftShoulderOuterU: number;
  rightShoulderOuterU: number;
  bankAngleRad: number;
  forwardLanes: number;
  hasCenterMedian: boolean;
  forwardMidU: number;
  forwardWidthM: number;
  isBridge: boolean;
  leftParapetU: number;
  rightParapetU: number;
  /** Offset from centerline along +right where post or board anchors */
  lateralU: number;
  clearanceM: number;
  palette: 'blue' | 'green';
  bgHex: string;
  topBandHex: string;
  shield: string;
  title: string;
  subtitle: string;
  exitTab?: string;
  destinations: OsmSignDestinationRow[];
  laneArrows: string[];
  speedLimitKmh?: number;
  kmMarkText?: string;
  nextTown?: string;
  nextKmText?: string;
  chevronTurnDir?: 'left' | 'right';
}

export interface OsmSignStats {
  built: boolean;
  totalSigns: number;
  gantryCount: number;
  cantileverCount: number;
  blueBoardCount: number;
  greenBoardCount: number;
  speedLimitCount: number;
  kmStoneCount: number;
  chevronCount: number;
  minGantryClearanceM: number;
  maxSignsInsideTunnels: number;
  postsOutsideGuardrail: boolean;
  meshCount: number;
  triangleCount: number;
}

export type OsmSignFocusTarget =
  | 'sign_blue'
  | 'sign_green'
  | 'sign_cantilever'
  | 'sign_speed'
  | 'sign_milestone'
  | 'sign_chevron'
  | { signId: string }
  | { index: number };

export interface OsmSignCameraPose {
  position: THREE.Vector3;
  lookAt: THREE.Vector3;
  label: string;
  signId: string;
}

export interface OsmSignBuildResult {
  group: THREE.Group;
  signs: OsmPlannedSign[];
  stats: OsmSignStats;
  setNightIllumination: (nightFactor01: number) => void;
  getCameraPose: (target: OsmSignFocusTarget) => OsmSignCameraPose | null;
  dispose: () => void;
}

// ---------------------------------------------------------------------------
// Pure Helpers: Sampling, IRC Palette, Distance Calculation, Clearance Rules
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function formatSignDistanceText(meters: number): string {
  const safeM = Math.max(10, meters);
  if (safeM < 950) {
    const rounded = Math.max(50, Math.round(safeM / 10) * 10);
    return `${rounded} m`;
  }
  const km = safeM / 1000;
  if (km < 10) {
    return `${km.toFixed(1)} km`;
  }
  return `${Math.round(km)} km`;
}

export function isExpresswayClass(highway: string, ref: string | null): boolean {
  const hw = highway.toLowerCase();
  if (hw === 'motorway' || hw === 'motorway_link') return true;
  if (ref && /\b(NE|KMP|WPE|EPE|EXPRESSWAY|EXPY)\b/i.test(ref)) return true;
  return false;
}

export function interpolatePathAtS(
  path: OsmSampledPath,
  targetSM: number
): OsmRoadSample | null {
  const samples = path.samples;
  if (samples.length === 0) return null;
  if (samples.length === 1 || targetSM <= samples[0].sM) return { ...samples[0] };
  const last = samples[samples.length - 1];
  if (targetSM >= last.sM) return { ...last };

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].sM <= targetSM) lo = mid;
    else hi = mid;
  }

  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(1e-5, b.sM - a.sM);
  const alpha = clamp((targetSM - a.sM) / span, 0, 1);
  const tx = a.tx + (b.tx - a.tx) * alpha;
  const ty = a.ty + (b.ty - a.ty) * alpha;
  const tz = a.tz + (b.tz - a.tz) * alpha;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  const nTx = tx / tLen;
  const nTy = ty / tLen;
  const nTz = tz / tLen;
  const xzLen = Math.hypot(nTx, nTz) || 1;

  return {
    sM: targetSM,
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    z: a.z + (b.z - a.z) * alpha,
    tx: nTx,
    ty: nTy,
    tz: nTz,
    rx: -nTz / xzLen,
    rz: nTx / xzLen,
    lanes: alpha < 0.5 ? a.lanes : b.lanes,
    laneWidthM: a.laneWidthM,
    roadWidthM: a.roadWidthM + (b.roadWidthM - a.roadWidthM) * alpha,
    maxspeedKmh: alpha < 0.5 ? a.maxspeedKmh : b.maxspeedKmh,
    highway: alpha < 0.5 ? a.highway : b.highway,
    curvature: a.curvature + (b.curvature - a.curvature) * alpha,
    bankAngleRad: a.bankAngleRad + (b.bankAngleRad - a.bankAngleRad) * alpha,
    bridge: a.bridge || b.bridge,
    tunnel: a.tunnel || b.tunnel,
  };
}

function isWithinTunnelExclusion(
  route: NormalizedRouteData,
  carriagewayId: string,
  sample: OsmRoadSample
): boolean {
  if (sample.tunnel) return true;
  const margin = OSM_SIGN_BUILDER_CONFIG.spacing.tunnelExclusionMarginM;
  for (const tun of route.tunnels) {
    if (tun.carriagewayId !== carriagewayId) continue;
    if (sample.sM >= tun.startSM - margin && sample.sM <= tun.endSM + margin) {
      return true;
    }
  }
  return false;
}

function nudgeOutOfTunnel(
  route: NormalizedRouteData,
  path: OsmSampledPath,
  desiredSM: number,
  avoidBridge = false
): number | null {
  const sMin = path.samples[0]?.sM ?? 0;
  const sMax = path.samples[path.samples.length - 1]?.sM ?? 0;
  const candidates = [desiredSM];
  const step = 18;
  for (let offset = step; offset <= 120; offset += step) {
    candidates.push(desiredSM - offset, desiredSM + offset);
  }
  for (const sTry of candidates) {
    if (sTry < sMin + 12 || sTry > sMax - 12) continue;
    const smp = interpolatePathAtS(path, sTry);
    if (!smp) continue;
    if (isWithinTunnelExclusion(route, path.id, smp)) continue;
    if (avoidBridge && smp.bridge) continue;
    return sTry;
  }
  if (avoidBridge) {
    // Allow fallback to bridge-anchored placement only if bridge exceeds nudge range and not in tunnel
    for (const sTry of candidates) {
      if (sTry < sMin + 12 || sTry > sMax - 12) continue;
      const smp = interpolatePathAtS(path, sTry);
      if (smp && !isWithinTunnelExclusion(route, path.id, smp)) {
        return sTry;
      }
    }
  }
  return null;
}

function lookupRawPointAttrsAtS(
  cw: NormalizedCarriageway,
  sM: number
): { ref: string | null; name: string | null; destination: string | null } {
  const pts = cw.points;
  if (pts.length === 0) return { ref: null, name: null, destination: null };
  let best = pts[0];
  let bestDelta = Math.abs(pts[0].sM - sM);
  for (const pt of pts) {
    const d = Math.abs(pt.sM - sM);
    if (d < bestDelta) {
      bestDelta = d;
      best = pt;
    }
  }
  // Prefer nearest ref/name along carriageway if point itself lacks one
  let ref = best.ref;
  if (!ref) {
    for (let i = best.index; i >= 0; i--) {
      if (pts[i].ref) {
        ref = pts[i].ref;
        break;
      }
    }
  }
  if (!ref) {
    for (const pt of pts) {
      if (pt.ref) {
        ref = pt.ref;
        break;
      }
    }
  }
  return { ref, name: best.name ?? cw.name, destination: best.destination };
}

function findNearbyRampAhead(
  ramps: NormalizedRamp[],
  carriagewayId: string,
  sample: OsmRoadSample
): { ramp: NormalizedRamp; distM: number; side: 'left' | 'right' } | null {
  let best: { ramp: NormalizedRamp; distM: number; side: 'left' | 'right' } | null = null;
  const win = OSM_SIGN_BUILDER_CONFIG.spacing.rampApproachWindowM;
  for (const ramp of ramps) {
    if (ramp.fromCarriageway !== carriagewayId || ramp.points.length < 2) continue;
    const p0 = ramp.points[0];
    const pNext = ramp.points[Math.min(2, ramp.points.length - 1)];
    const dForward = (p0.x - sample.x) * sample.tx + (p0.z - sample.z) * sample.tz;
    if (dForward < 10 || dForward > win) continue;
    const latProbe = (pNext.x - p0.x) * sample.rx + (pNext.z - p0.z) * sample.rz;
    const side: 'left' | 'right' = latProbe < -0.5 ? 'left' : 'right';
    if (!best || dForward < best.distM) {
      best = { ramp, distM: dForward, side };
    }
  }
  return best;
}

function resolveDestinationDistanceText(
  placeName: string,
  signSM: number,
  cw: NormalizedCarriageway,
  route: NormalizedRouteData,
  nearbyRamp: { ramp: NormalizedRamp; distM: number; side: 'left' | 'right' } | null,
  rowIndex: number
): string {
  const lower = placeName.toLowerCase();

  // 1. Exact match against landmarks downstream
  let bestTargetSM: number | null = null;
  for (const lm of route.landmarks) {
    if (lm.sM === null || lm.sM <= signSM + 25) continue;
    const lmLower = lm.name.toLowerCase();
    if (lower.includes(lmLower) || lmLower.includes(lower)) {
      if (bestTargetSM === null || lm.sM < bestTargetSM) {
        bestTargetSM = lm.sM;
      }
    }
  }

  // 2. Match against downstream route points or carriageway name
  if (bestTargetSM === null) {
    for (const pt of cw.points) {
      if (pt.sM <= signSM + 25) continue;
      const ptLabel = `${pt.name ?? ''} ${pt.destination ?? ''}`.toLowerCase();
      if (ptLabel && lower.split(/[\s,/-]+/).some((tok) => tok.length >= 4 && ptLabel.includes(tok))) {
        bestTargetSM = pt.sM;
        break;
      }
    }
  }

  // 3. Match against downstream tunnels or bridges
  if (bestTargetSM === null) {
    for (const span of [...route.tunnels, ...route.bridges]) {
      if (span.carriagewayId !== cw.id || span.startSM <= signSM + 20) continue;
      const sLower = span.name.toLowerCase();
      if (lower.includes(sLower) || sLower.includes(lower)) {
        bestTargetSM = span.startSM;
        break;
      }
    }
  }

  if (bestTargetSM !== null) {
    return formatSignDistanceText(bestTargetSM - signSM);
  }

  // 4. Secondary branch/exit row when a ramp departs ahead
  if (nearbyRamp && rowIndex > 0) {
    return `EXIT ${formatSignDistanceText(nearbyRamp.distM)}`;
  }

  // 5. Fallback to actual remaining carriageway / route distance from OSM coordinates
  const cwEndSM = cw.points[cw.points.length - 1]?.sM ?? route.computedTotalM;
  const remaining = Math.max(60, cwEndSM - signSM);
  return formatSignDistanceText(remaining);
}

function findNextLandmarkLabel(
  signSM: number,
  cw: NormalizedCarriageway,
  route: NormalizedRouteData
): { name: string; distanceM: number } {
  const aheadLandmarks = route.landmarks
    .filter((lm): lm is NormalizedLandmark & { sM: number } => lm.sM !== null && lm.sM > signSM + 30)
    .sort((a, b) => a.sM - b.sM);
  if (aheadLandmarks.length > 0) {
    return {
      name: aheadLandmarks[0].name,
      distanceM: aheadLandmarks[0].sM - signSM,
    };
  }
  const aheadSigns = route.signs
    .filter((sg) => sg.carriagewayId === cw.id && sg.sM > signSM + 30 && sg.destinations.length > 0)
    .sort((a, b) => a.sM - b.sM);
  if (aheadSigns.length > 0) {
    return {
      name: aheadSigns[0].destinations[0],
      distanceM: aheadSigns[0].sM - signSM,
    };
  }
  const cwEndSM = cw.points[cw.points.length - 1]?.sM ?? route.computedTotalM;
  const endPt = cw.points[cw.points.length - 1];
  const fallbackName =
    endPt?.destination?.split(/[;|]/)[0]?.trim() ||
    endPt?.name ||
    cw.name;
  return {
    name: fallbackName,
    distanceM: Math.max(50, cwEndSM - signSM),
  };
}

/**
 * Pure deterministic planner translating NormalizedRouteData + OsmSampledPath[]
 * into positioned, collision-free, IRC-67 signage specs. Runs in Node without DOM/WebGL.
 */
export function buildOsmSignPlan(
  route: NormalizedRouteData,
  paths: OsmSampledPath[]
): { signs: OsmPlannedSign[]; stats: OsmSignStats } {
  const cfg = OSM_SIGN_BUILDER_CONFIG;
  const signs: OsmPlannedSign[] = [];
  const pathMap = new Map<string, OsmSampledPath>();
  for (const p of paths) {
    if (!p.isRamp) pathMap.set(p.id, p);
  }

  for (const cw of route.carriageways) {
    const path = pathMap.get(cw.id);
    if (!path || path.samples.length < 2) continue;
    const totalLen = path.totalLengthM;
    const majorPositions: number[] = [];

    const hasMajorNear = (sM: number, minSep: number) =>
      majorPositions.some((p) => Math.abs(p - sM) < minSep);

    const buildSignGeometryFields = (
      sample: OsmRoadSample,
      kind: OsmSignKind,
      lateralSign: -1 | 1 = 1
    ) => {
      const cross = resolveRoadCrossSection(
        sample.lanes,
        sample.laneWidthM,
        sample.highway,
        cw.direction,
        false
      );
      const bankExtraY =
        Math.max(Math.abs(cross.leftShoulderOuterU), Math.abs(cross.rightShoulderOuterU)) *
        Math.abs(Math.sin(sample.bankAngleRad));
      const clearanceM =
        kind === 'overhead_gantry'
          ? cfg.gantry.minClearanceM + bankExtraY
          : kind === 'cantilever_board'
            ? cfg.cantilever.boardBottomClearanceM
            : kind === 'speed_limit'
              ? cfg.speedLimit.discCenterHeightM - cfg.speedLimit.discRadiusM
              : 0;
      const forwardLanes = cross.hasCenterMedian
        ? Math.max(1, Math.floor(sample.lanes / 2))
        : sample.lanes;
      const forwardMidU = cross.hasCenterMedian
        ? (cross.leftRoadEdgeU - cross.medianHalfWidthM) * 0.5
        : (cross.leftRoadEdgeU + cross.rightRoadEdgeU) * 0.5;
      const forwardWidthM = forwardLanes * cross.laneWidthM;
      // Indian Left-Hand Traffic (LHT): outer slow-lane shoulder is -leftGuardrailU
      let lateralU = 0;
      if (kind === 'cantilever_board') {
        lateralU = cross.leftGuardrailU - cfg.cantilever.postOffsetFromShoulderM;
      } else if (kind === 'speed_limit') {
        lateralU = cross.leftGuardrailU - cfg.speedLimit.offsetFromShoulderM;
      } else if (kind === 'km_stone') {
        lateralU = cross.leftGuardrailU - cfg.kmStone.offsetFromShoulderM;
      } else if (kind === 'chevron') {
        lateralU =
          lateralSign < 0
            ? cross.leftGuardrailU - cfg.chevron.offsetFromShoulderM
            : cross.rightGuardrailU + cfg.chevron.offsetFromShoulderM;
      }
      return {
        cross,
        clearanceM,
        forwardLanes,
        forwardMidU,
        forwardWidthM,
        lateralU,
      };
    };

    // 1. Directional Gantries & Cantilevers from route.signs (or point destination tags)
    const cwRawSigns: NormalizedSign[] = route.signs
      .filter((s) => s.carriagewayId === cw.id)
      .sort((a, b) => a.sM - b.sM);

    // If OSM route has no explicit sign/destination tags on a >= 500m carriageway, synthesize
    // a single data-derived corridor confirmation sign from its actual ref/name/endpoints.
    const effectiveSigns: NormalizedSign[] = [...cwRawSigns];
    if (effectiveSigns.length === 0 && totalLen >= 500) {
      const confirmS = clamp(totalLen * 0.14, 70, 240);
      const attrs = lookupRawPointAttrsAtS(cw, confirmS);
      const nxt = findNextLandmarkLabel(confirmS, cw, route);
      effectiveSigns.push({
        id: `${cw.id}_corridor_confirm`,
        carriagewayId: cw.id,
        sM: confirmS,
        ref: attrs.ref,
        destinations: [nxt.name],
        gantry: true,
      });
    }

    for (const rawSign of effectiveSigns) {
      const placedSM = nudgeOutOfTunnel(route, path, rawSign.sM, true);
      if (placedSM === null) continue;
      if (hasMajorNear(placedSM, cfg.spacing.minMajorSignSeparationM)) continue;

      const sample = interpolatePathAtS(path, placedSM);
      if (!sample) continue;
      const attrs = lookupRawPointAttrsAtS(cw, placedSM);
      const shield = rawSign.ref ?? attrs.ref ?? cw.name ?? sample.highway.toUpperCase();
      const expy = isExpresswayClass(sample.highway, shield);
      const palette: 'blue' | 'green' = expy ? 'blue' : 'green';
      const bgHex = expy ? cfg.colors.expresswayBlue : cfg.colors.highwayGreen;
      const isGantry = rawSign.gantry || sample.lanes >= 3 || expy || sample.highway === 'trunk';
      const kind: OsmSignKind = isGantry ? 'overhead_gantry' : 'cantilever_board';
      const geoFields = buildSignGeometryFields(sample, kind);
      const nearbyRamp = findNearbyRampAhead(route.ramps, cw.id, sample);

      const destRows: OsmSignDestinationRow[] = rawSign.destinations.slice(0, 3).map((dest, idx) => {
        const isLast = idx === rawSign.destinations.length - 1;
        const arrow =
          nearbyRamp && isLast && rawSign.destinations.length > 1
            ? nearbyRamp.side === 'left'
              ? '↖'
              : '↗'
            : '↑';
        return {
          arrow,
          place: dest.toUpperCase(),
          distanceText: resolveDestinationDistanceText(dest, placedSM, cw, route, nearbyRamp, idx),
        };
      });

      const arrowCount = clamp(geoFields.forwardLanes, 1, 4);
      const laneArrows: string[] = [];
      for (let a = 0; a < arrowCount; a++) {
        if (nearbyRamp && nearbyRamp.side === 'right' && a === arrowCount - 1 && arrowCount >= 2) {
          laneArrows.push('↘');
        } else if (nearbyRamp && nearbyRamp.side === 'left' && a === 0 && arrowCount >= 2) {
          laneArrows.push('↙');
        } else {
          laneArrows.push('↓');
        }
      }

      signs.push({
        id: rawSign.id,
        carriagewayId: cw.id,
        kind,
        sM: placedSM,
        x: sample.x,
        y: sample.y,
        z: sample.z,
        tx: sample.tx,
        ty: sample.ty,
        tz: sample.tz,
        rx: sample.rx,
        rz: sample.rz,
        roadWidthM: sample.roadWidthM,
        leftGuardrailU: geoFields.cross.leftGuardrailU,
        rightGuardrailU: geoFields.cross.rightGuardrailU,
        leftShoulderOuterU: geoFields.cross.leftShoulderOuterU,
        rightShoulderOuterU: geoFields.cross.rightShoulderOuterU,
        bankAngleRad: sample.bankAngleRad,
        forwardLanes: geoFields.forwardLanes,
        hasCenterMedian: geoFields.cross.hasCenterMedian,
        forwardMidU: geoFields.forwardMidU,
        forwardWidthM: geoFields.forwardWidthM,
        isBridge: sample.bridge,
        leftParapetU: geoFields.cross.leftParapetInnerU,
        rightParapetU: geoFields.cross.rightParapetInnerU,
        lateralU: geoFields.lateralU,
        clearanceM: geoFields.clearanceM,
        palette,
        bgHex,
        topBandHex: expy ? cfg.colors.highwayGreen : cfg.colors.shieldYellow,
        shield,
        title: attrs.name ?? cw.name,
        subtitle: `${sample.highway.toUpperCase()} · ${geoFields.forwardLanes} LANE${geoFields.forwardLanes === 1 ? '' : 'S'}`,
        exitTab: nearbyRamp ? 'EXIT' : undefined,
        destinations: destRows,
        laneArrows,
      });
      majorPositions.push(placedSM);
    }

    // 2. Toll Plaza Advance Warning Signs (visual signage only from route.tolls)
    const cwTolls: NormalizedToll[] = route.tolls.filter((t) => t.carriagewayId === cw.id);
    for (const toll of cwTolls) {
      const desiredSM = Math.max(35, toll.sM - cfg.spacing.tollAdvanceDistanceM);
      const placedSM = nudgeOutOfTunnel(route, path, desiredSM, true);
      if (placedSM === null) continue;
      if (hasMajorNear(placedSM, 40)) continue;

      const sample = interpolatePathAtS(path, placedSM);
      if (!sample) continue;
      const attrs = lookupRawPointAttrsAtS(cw, placedSM);
      const geoFields = buildSignGeometryFields(sample, 'cantilever_board');
      const distAheadM = Math.max(40, toll.sM - placedSM);

      signs.push({
        id: `${toll.id}_warn_sign`,
        carriagewayId: cw.id,
        kind: 'cantilever_board',
        sM: placedSM,
        x: sample.x,
        y: sample.y,
        z: sample.z,
        tx: sample.tx,
        ty: sample.ty,
        tz: sample.tz,
        rx: sample.rx,
        rz: sample.rz,
        roadWidthM: sample.roadWidthM,
        leftGuardrailU: geoFields.cross.leftGuardrailU,
        rightGuardrailU: geoFields.cross.rightGuardrailU,
        leftShoulderOuterU: geoFields.cross.leftShoulderOuterU,
        rightShoulderOuterU: geoFields.cross.rightShoulderOuterU,
        bankAngleRad: sample.bankAngleRad,
        forwardLanes: geoFields.forwardLanes,
        hasCenterMedian: geoFields.cross.hasCenterMedian,
        forwardMidU: geoFields.forwardMidU,
        forwardWidthM: geoFields.forwardWidthM,
        isBridge: sample.bridge,
        leftParapetU: geoFields.cross.leftParapetInnerU,
        rightParapetU: geoFields.cross.rightParapetInnerU,
        lateralU: geoFields.lateralU,
        clearanceM: geoFields.clearanceM,
        palette: 'blue',
        bgHex: cfg.colors.expresswayBlue,
        topBandHex: cfg.colors.shieldYellow,
        shield: attrs.ref ?? 'FASTag',
        title: toll.name.toUpperCase(),
        subtitle: `TOLL PLAZA AHEAD · ${toll.lanes} LANES`,
        exitTab: 'TOLL',
        destinations: [
          {
            arrow: '↑',
            place: toll.name.toUpperCase(),
            distanceText: formatSignDistanceText(distAheadM),
          },
          {
            arrow: '⚠',
            place: 'REDUCE SPEED · FASTag LANES',
            distanceText: `${toll.lanes} LANES`,
          },
        ],
        laneArrows: ['↓', '↓'],
      });
      majorPositions.push(placedSM);
    }

    // 3. IRC-67 Speed Limit Signs at corridor entry and every maxspeedKmh transition
    const speedTargets: Array<{ sM: number; limitKmh: number }> = [];
    if (cw.points.length > 0) {
      speedTargets.push({
        sM: Math.min(48, totalLen * 0.08),
        limitKmh: cw.points[0].maxspeedKmh,
      });
      let prevSpeed = cw.points[0].maxspeedKmh;
      for (let i = 1; i < cw.points.length; i++) {
        const pt = cw.points[i];
        if (pt.maxspeedKmh !== prevSpeed) {
          speedTargets.push({ sM: pt.sM, limitKmh: pt.maxspeedKmh });
          prevSpeed = pt.maxspeedKmh;
        }
      }
    }

    const placedSpeedPositions: number[] = [];
    for (let idx = 0; idx < speedTargets.length; idx++) {
      const target = speedTargets[idx];
      const placedSM = nudgeOutOfTunnel(route, path, target.sM, true);
      if (placedSM === null) continue;
      if (placedSpeedPositions.some((p) => Math.abs(p - placedSM) < cfg.spacing.minSpeedSignSeparationM)) {
        continue;
      }
      const sample = interpolatePathAtS(path, placedSM);
      if (!sample || sample.bridge) continue;
      const geoFields = buildSignGeometryFields(sample, 'speed_limit');
      const expy = isExpresswayClass(sample.highway, lookupRawPointAttrsAtS(cw, placedSM).ref);

      signs.push({
        id: `${cw.id}_speed_${idx}_${target.limitKmh}`,
        carriagewayId: cw.id,
        kind: 'speed_limit',
        sM: placedSM,
        x: sample.x,
        y: sample.y,
        z: sample.z,
        tx: sample.tx,
        ty: sample.ty,
        tz: sample.tz,
        rx: sample.rx,
        rz: sample.rz,
        roadWidthM: sample.roadWidthM,
        leftGuardrailU: geoFields.cross.leftGuardrailU,
        rightGuardrailU: geoFields.cross.rightGuardrailU,
        leftShoulderOuterU: geoFields.cross.leftShoulderOuterU,
        rightShoulderOuterU: geoFields.cross.rightShoulderOuterU,
        bankAngleRad: sample.bankAngleRad,
        forwardLanes: geoFields.forwardLanes,
        hasCenterMedian: geoFields.cross.hasCenterMedian,
        forwardMidU: geoFields.forwardMidU,
        forwardWidthM: geoFields.forwardWidthM,
        isBridge: sample.bridge,
        leftParapetU: geoFields.cross.leftParapetInnerU,
        rightParapetU: geoFields.cross.rightParapetInnerU,
        lateralU: geoFields.lateralU,
        clearanceM: geoFields.clearanceM,
        palette: expy ? 'blue' : 'green',
        bgHex: expy ? cfg.colors.expresswayBlue : cfg.colors.highwayGreen,
        topBandHex: cfg.colors.shieldYellow,
        shield: `${target.limitKmh}`,
        title: `SPEED LIMIT ${target.limitKmh}`,
        subtitle: 'KM/H',
        destinations: [],
        laneArrows: [],
        speedLimitKmh: target.limitKmh,
      });
      placedSpeedPositions.push(placedSM);
    }

    // 4. NHAI Kilometer Milestone Pillars along non-bridge, non-tunnel shoulder
    const kmInterval =
      totalLen <= cfg.kmStone.shortCorridorThresholdM
        ? cfg.kmStone.shortCorridorIntervalM
        : cfg.kmStone.longCorridorIntervalM;
    for (let s = 180; s < totalLen - 80; s += kmInterval) {
      const sample = interpolatePathAtS(path, s);
      if (!sample || sample.bridge || isWithinTunnelExclusion(route, cw.id, sample)) continue;
      const attrs = lookupRawPointAttrsAtS(cw, s);
      const shield = attrs.ref ?? cw.name;
      const expy = isExpresswayClass(sample.highway, shield);
      const isHill = sample.highway === 'secondary' || sample.highway === 'tertiary';
      const topBandHex = expy
        ? cfg.colors.highwayGreen
        : isHill
          ? cfg.colors.hillOrange
          : cfg.colors.shieldYellow;
      const nxt = findNextLandmarkLabel(s, cw, route);
      const geoFields = buildSignGeometryFields(sample, 'km_stone');
      const kmVal = s / 1000;
      const kmMarkText = kmVal < 10 ? kmVal.toFixed(1) : `${Math.round(kmVal)}`;

      signs.push({
        id: `${cw.id}_km_${Math.round(s)}`,
        carriagewayId: cw.id,
        kind: 'km_stone',
        sM: s,
        x: sample.x,
        y: sample.y,
        z: sample.z,
        tx: sample.tx,
        ty: sample.ty,
        tz: sample.tz,
        rx: sample.rx,
        rz: sample.rz,
        roadWidthM: sample.roadWidthM,
        leftGuardrailU: geoFields.cross.leftGuardrailU,
        rightGuardrailU: geoFields.cross.rightGuardrailU,
        leftShoulderOuterU: geoFields.cross.leftShoulderOuterU,
        rightShoulderOuterU: geoFields.cross.rightShoulderOuterU,
        bankAngleRad: sample.bankAngleRad,
        forwardLanes: geoFields.forwardLanes,
        hasCenterMedian: geoFields.cross.hasCenterMedian,
        forwardMidU: geoFields.forwardMidU,
        forwardWidthM: geoFields.forwardWidthM,
        isBridge: sample.bridge,
        leftParapetU: geoFields.cross.leftParapetInnerU,
        rightParapetU: geoFields.cross.rightParapetInnerU,
        lateralU: geoFields.lateralU,
        clearanceM: 0,
        palette: expy ? 'blue' : 'green',
        bgHex: expy ? cfg.colors.expresswayBlue : cfg.colors.highwayGreen,
        topBandHex,
        shield: shield.slice(0, 10),
        title: nxt.name,
        subtitle: formatSignDistanceText(nxt.distanceM),
        destinations: [],
        laneArrows: [],
        kmMarkText,
        nextTown: nxt.name,
        nextKmText: formatSignDistanceText(nxt.distanceM),
      });
    }

    // 5. Outer-Curve Hazard Chevrons wherever curvature exceeds IRC curve threshold
    let nextChevronSM = 0;
    for (const sample of path.samples) {
      if (sample.sM < nextChevronSM) continue;
      if (sample.bridge || isWithinTunnelExclusion(route, cw.id, sample)) continue;
      if (Math.abs(sample.curvature) < cfg.chevron.minCurvature) continue;

      // Turning right (+curvature) puts outside curve shoulder on the left (-1)
      const outerSide: -1 | 1 = sample.curvature > 0 ? -1 : 1;
      const chevronTurnDir: 'left' | 'right' = sample.curvature > 0 ? 'right' : 'left';
      const geoFields = buildSignGeometryFields(sample, 'chevron', outerSide);

      signs.push({
        id: `${cw.id}_chev_${Math.round(sample.sM)}`,
        carriagewayId: cw.id,
        kind: 'chevron',
        sM: sample.sM,
        x: sample.x,
        y: sample.y,
        z: sample.z,
        tx: sample.tx,
        ty: sample.ty,
        tz: sample.tz,
        rx: sample.rx,
        rz: sample.rz,
        roadWidthM: sample.roadWidthM,
        leftGuardrailU: geoFields.cross.leftGuardrailU,
        rightGuardrailU: geoFields.cross.rightGuardrailU,
        leftShoulderOuterU: geoFields.cross.leftShoulderOuterU,
        rightShoulderOuterU: geoFields.cross.rightShoulderOuterU,
        bankAngleRad: sample.bankAngleRad,
        forwardLanes: geoFields.forwardLanes,
        hasCenterMedian: geoFields.cross.hasCenterMedian,
        forwardMidU: geoFields.forwardMidU,
        forwardWidthM: geoFields.forwardWidthM,
        isBridge: sample.bridge,
        leftParapetU: geoFields.cross.leftParapetInnerU,
        rightParapetU: geoFields.cross.rightParapetInnerU,
        lateralU: geoFields.lateralU,
        clearanceM: geoFields.clearanceM,
        palette: 'green',
        bgHex: cfg.colors.shieldYellow,
        topBandHex: cfg.colors.shieldYellow,
        shield: 'CURVE',
        title: chevronTurnDir === 'right' ? 'RIGHT CURVE' : 'LEFT CURVE',
        subtitle: '',
        destinations: [],
        laneArrows: [],
        chevronTurnDir,
      });
      nextChevronSM = sample.sM + cfg.chevron.spacingM;
    }
  }

  // Build audit stats
  let gantryCount = 0;
  let cantileverCount = 0;
  let blueBoardCount = 0;
  let greenBoardCount = 0;
  let speedLimitCount = 0;
  let kmStoneCount = 0;
  let chevronCount = 0;
  let minGantryClearanceM = Infinity;
  let maxSignsInsideTunnels = 0;
  let postsOutsideGuardrail = true;

  for (const sign of signs) {
    const path = pathMap.get(sign.carriagewayId);
    const smp = path ? interpolatePathAtS(path, sign.sM) : null;
    if (smp && isWithinTunnelExclusion(route, sign.carriagewayId, smp)) {
      maxSignsInsideTunnels++;
    }
    if (sign.kind === 'overhead_gantry') {
      gantryCount++;
      minGantryClearanceM = Math.min(minGantryClearanceM, sign.clearanceM);
      if (sign.palette === 'blue') blueBoardCount++;
      else greenBoardCount++;
    } else if (
      sign.kind === 'cantilever_board' ||
      sign.kind === 'speed_limit' ||
      sign.kind === 'km_stone' ||
      sign.kind === 'chevron'
    ) {
      if (sign.kind === 'cantilever_board') {
        cantileverCount++;
        if (sign.palette === 'blue') blueBoardCount++;
        else greenBoardCount++;
      } else if (sign.kind === 'speed_limit') {
        speedLimitCount++;
      } else if (sign.kind === 'km_stone') {
        kmStoneCount++;
      } else {
        chevronCount++;
      }

      if (sign.lateralU > sign.leftGuardrailU && sign.lateralU < sign.rightGuardrailU) {
        postsOutsideGuardrail = false;
      }
    }
  }

  return {
    signs,
    stats: {
      built: true,
      totalSigns: signs.length,
      gantryCount,
      cantileverCount,
      blueBoardCount,
      greenBoardCount,
      speedLimitCount,
      kmStoneCount,
      chevronCount,
      minGantryClearanceM: Number.isFinite(minGantryClearanceM)
        ? Number(minGantryClearanceM.toFixed(2))
        : 0,
      maxSignsInsideTunnels,
      postsOutsideGuardrail,
      meshCount: 0,
      triangleCount: 0,
    },
  };
}

// ---------------------------------------------------------------------------
// High-Contrast IRC-67 Signboard & Symbol Texture Synthesis
// ---------------------------------------------------------------------------

function makeOverheadSignTexture(
  sign: OsmPlannedSign,
  anisotropy: number
): THREE.CanvasTexture {
  const w = OSM_SIGN_BUILDER_CONFIG.textures.boardWidthPx;
  const h = OSM_SIGN_BUILDER_CONFIG.textures.boardHeightPx;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Background (NHAI Expressway Royal Blue #0b4ea2 or NH Highway Emerald Green #0b6b3a)
  ctx.fillStyle = sign.bgHex;
  ctx.fillRect(0, 0, w, h);

  // Subtle metallic micro-sheen gradient for physical retroreflective plate look
  const sheen = ctx.createLinearGradient(0, 0, 0, h);
  sheen.addColorStop(0, 'rgba(255,255,255,0.06)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.12)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  // Outer reflective white border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, w - 28, h - 28);

  // Route Shield Badge (top-left, yellow/white high contrast)
  ctx.fillStyle = '#facc15';
  ctx.fillRect(36, 30, 210, 52);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 30, 210, 52);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 26px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sign.shield.slice(0, 14), 141, 57, 192);

  // Optional EXIT yellow tab top-right
  if (sign.exitTab) {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(w - 208, 30, 172, 52);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.strokeRect(w - 208, 30, 172, 52);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 26px system-ui, sans-serif';
    ctx.fillText(sign.exitTab, w - 122, 57, 156);
  }

  // Header road title + lane info
  const headerX = 266;
  const headerMaxW = sign.exitTab ? w - 496 : w - 310;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`${sign.title.toUpperCase()}  ·  ${sign.subtitle}`, headerX, 57, headerMaxW);

  // Horizontal divider
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  ctx.fillRect(36, 94, w - 72, 3);

  // Destination rows with calculated real distances
  const hasBottomArrows = sign.laneArrows.length > 0 && sign.kind === 'overhead_gantry';
  const rowsTop = 108;
  const rowsBottom = hasBottomArrows ? h - 86 : h - 30;
  const rows = sign.destinations.length > 0
    ? sign.destinations
    : [{ arrow: '↑', place: sign.title.toUpperCase(), distanceText: 'AHEAD' }];
  const rowH = Math.floor((rowsBottom - rowsTop) / rows.length);

  rows.forEach((row, idx) => {
    const cy = rowsTop + idx * rowH + rowH * 0.5;
    ctx.fillStyle = '#facc15';
    ctx.font = '900 40px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(row.arrow, 44, cy);

    ctx.fillStyle = '#ffffff';
    let fontSize = rows.length === 1 ? 46 : rows.length === 2 ? 38 : 32;
    ctx.font = `900 ${fontSize}px system-ui, sans-serif`;
    const maxPlaceW = w - 335;
    while (fontSize > 22 && ctx.measureText(row.place).width > maxPlaceW) {
      fontSize -= 2;
      ctx.font = `900 ${fontSize}px system-ui, sans-serif`;
    }
    ctx.fillText(row.place, 106, cy, maxPlaceW);

    ctx.fillStyle = '#fde68a';
    ctx.font = '900 34px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(row.distanceText, w - 44, cy, 185);
  });

  // Lane-specific IRC arrows across bottom strip matching forward lane count
  if (hasBottomArrows) {
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(36, h - 84, w - 72, 2);
    const usableW = w - 120;
    const count = sign.laneArrows.length;
    sign.laneArrows.forEach((arr, idx) => {
      const cx = 60 + ((idx + 0.5) / count) * usableW;
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 44px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(arr, cx, h - 48);
    });
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeSpeedLimitSignTexture(limitKmh: number, anisotropy: number): THREE.CanvasTexture {
  const sz = OSM_SIGN_BUILDER_CONFIG.speedLimit.textureSizePx;
  const canvas = document.createElement('canvas');
  canvas.width = sz;
  canvas.height = sz;
  const ctx = canvas.getContext('2d')!;
  const c = sz * 0.5;

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(c, c, c - 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = Math.round(sz * 0.115);
  ctx.beginPath();
  ctx.arc(c, c, c * 0.81, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = `900 ${Math.round(sz * 0.36)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(limitKmh), c, c + 4, sz * 0.62);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeKmMilestoneTexture(sign: OsmPlannedSign, anisotropy: number): THREE.CanvasTexture {
  const w = OSM_SIGN_BUILDER_CONFIG.textures.milestoneWidthPx;
  const h = OSM_SIGN_BUILDER_CONFIG.textures.milestoneHeightPx;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = sign.topBandHex;
  ctx.fillRect(0, 0, w, Math.round(h * 0.33));

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  const isLightBand = sign.topBandHex.toLowerCase() === '#facc15';
  ctx.fillStyle = isLightBand ? '#0f172a' : '#ffffff';
  ctx.font = '900 38px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(sign.shield.slice(0, 10), w * 0.5, h * 0.17, w - 28);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillText((sign.nextTown ?? sign.title).slice(0, 14).toUpperCase(), w * 0.5, h * 0.49, w - 24);

  ctx.font = '900 58px system-ui, sans-serif';
  ctx.fillText((sign.nextKmText ?? '1 km').toUpperCase(), w * 0.5, h * 0.70, w - 24);

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText(`KM ${sign.kmMarkText ?? '0.0'}`, w * 0.5, h * 0.89, w - 24);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeChevronBoardTexture(turnDir: 'left' | 'right', anisotropy: number): THREE.CanvasTexture {
  const w = OSM_SIGN_BUILDER_CONFIG.textures.chevronWidthPx;
  const h = OSM_SIGN_BUILDER_CONFIG.textures.chevronHeightPx;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  ctx.fillStyle = '#0f172a';
  for (const cx of [w * 0.28, w * 0.62]) {
    ctx.beginPath();
    if (turnDir === 'right') {
      ctx.moveTo(cx - 24, 22);
      ctx.lineTo(cx + 8, 22);
      ctx.lineTo(cx + 42, h * 0.5);
      ctx.lineTo(cx + 8, h - 22);
      ctx.lineTo(cx - 24, h - 22);
      ctx.lineTo(cx + 10, h * 0.5);
    } else {
      ctx.moveTo(cx + 24, 22);
      ctx.lineTo(cx - 8, 22);
      ctx.lineTo(cx - 42, h * 0.5);
      ctx.lineTo(cx - 8, h - 22);
      ctx.lineTo(cx + 24, h - 22);
      ctx.lineTo(cx - 10, h * 0.5);
    }
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

// ---------------------------------------------------------------------------
// Lean Merged Structural Mesh Accumulator
// ---------------------------------------------------------------------------

class SignGeometryAccumulator {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];
  private vCount = 0;

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  appendBox(
    basis: THREE.Matrix4,
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    rotZRad = 0
  ): void {
    const box = new THREE.BoxGeometry(sx, sy, sz);
    const localM = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotZRad);
    localM.compose(new THREE.Vector3(cx, cy, cz), q, new THREE.Vector3(1, 1, 1));
    localM.premultiply(basis);
    box.applyMatrix4(localM);

    const pos = box.getAttribute('position');
    const norm = box.getAttribute('normal');
    const uv = box.getAttribute('uv');
    const idx = box.getIndex();

    for (let i = 0; i < pos.count; i++) {
      this.positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      this.normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      this.uvs.push(uv.getX(i), uv.getY(i));
    }
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        this.indices.push(this.vCount + idx.getX(i));
      }
    }
    this.vCount += pos.count;
    box.dispose();
  }

  toBufferGeometry(): THREE.BufferGeometry | null {
    if (this.indices.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setIndex(this.indices);
    return geo;
  }
}

function makeSignFrameBasis(sign: OsmPlannedSign): THREE.Matrix4 {
  const xAxis = new THREE.Vector3(sign.rx, 0, sign.rz).normalize();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const xzLen = Math.hypot(sign.tx, sign.tz) || 1;
  // +Z points back toward approaching driver (-tangent)
  const zAxis = new THREE.Vector3(-sign.tx / xzLen, 0, -sign.tz / xzLen);
  const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  m.setPosition(sign.x, sign.y, sign.z);
  return m;
}

// ---------------------------------------------------------------------------
// Three.js Builder
// ---------------------------------------------------------------------------

export function buildOsmSignsFromRouteData(
  route: NormalizedRouteData,
  paths: OsmSampledPath[],
  options: { isSoftwareGl?: boolean } = {}
): OsmSignBuildResult {
  const cfg = OSM_SIGN_BUILDER_CONFIG;
  const anisotropy = options.isSoftwareGl ? 1 : 4;
  const { signs, stats } = buildOsmSignPlan(route, paths);

  const group = new THREE.Group();
  group.name = 'OSMRoadSignageGroup';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const retroSignMaterials: THREE.MeshStandardMaterial[] = [];

  const steelAcc = new SignGeometryAccumulator();
  const concreteAcc = new SignGeometryAccumulator();
  const luminaireAcc = new SignGeometryAccumulator();

  const steelMat = new THREE.MeshStandardMaterial({
    color: cfg.colors.steelHex,
    roughness: 0.36,
    metalness: 0.65,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: cfg.colors.concreteHex,
    roughness: 0.88,
    metalness: 0.04,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: cfg.colors.darkMetalHex,
    roughness: 0.45,
    metalness: 0.55,
  });
  const luminaireMat = new THREE.MeshStandardMaterial({
    color: cfg.colors.luminaireEmissiveHex,
    emissive: cfg.colors.luminaireEmissiveHex,
    emissiveIntensity: cfg.illumination.dayLuminaireEmissive,
    roughness: 0.25,
  });
  materials.push(steelMat, concreteMat, darkMetalMat, luminaireMat);

  let meshCount = 0;
  let triangleCount = 0;

  // Group instanced assets
  const speedInstancesByLimit = new Map<number, THREE.Matrix4[]>();
  const chevronInstances: Record<'left' | 'right', THREE.Matrix4[]> = {
    left: [],
    right: [],
  };

  for (const sign of signs) {
    const basis = makeSignFrameBasis(sign);

    if (sign.kind === 'overhead_gantry') {
      const gCfg = cfg.gantry;
      const uLeft = sign.isBridge
        ? sign.leftParapetU - 0.12
        : sign.leftGuardrailU - gCfg.columnHalfSpanExtraM;
      const uRight = sign.isBridge
        ? sign.rightParapetU + 0.12
        : sign.rightGuardrailU + gCfg.columnHalfSpanExtraM;
      const spanM = uRight - uLeft;
      const midU = (uLeft + uRight) * 0.5;
      const boardMidU = sign.hasCenterMedian ? sign.forwardMidU : midU;
      const trussBotY = sign.clearanceM + gCfg.boardHeightM * 0.5;
      const trussTopY = trussBotY + gCfg.trussHeightM;
      const colH = trussTopY;
      const boardY = sign.clearanceM + gCfg.boardHeightM * 0.5;
      const targetBoardSpan = sign.hasCenterMedian
        ? Math.max(gCfg.boardMinWidthM, sign.forwardWidthM * 0.94)
        : spanM * gCfg.boardWidthRatio;
      const boardW = clamp(
        targetBoardSpan,
        gCfg.boardMinWidthM,
        gCfg.boardMaxWidthM
      );

      // Left & Right 4-chord galvanized columns + concrete plinths
      for (const colU of [uLeft, uRight]) {
        concreteAcc.appendBox(
          basis,
          colU,
          gCfg.plinthHeightM * 0.5 - 0.1,
          0,
          gCfg.plinthSizeM,
          gCfg.plinthHeightM + 0.2,
          gCfg.plinthSizeM
        );
        const halfC = gCfg.columnWidthM * 0.5;
        for (const [ox, oz] of [
          [-halfC, -halfC],
          [halfC, -halfC],
          [-halfC, halfC],
          [halfC, halfC],
        ]) {
          steelAcc.appendBox(
            basis,
            colU + ox,
            colH * 0.5,
            oz,
            gCfg.chordSizeM,
            colH,
            gCfg.chordSizeM
          );
        }
        for (let ty = 1.6; ty < colH - 0.5; ty += 1.65) {
          steelAcc.appendBox(
            basis,
            colU,
            ty,
            0,
            gCfg.columnWidthM + gCfg.chordSizeM,
            0.08,
            gCfg.columnWidthM + gCfg.chordSizeM
          );
        }
      }

      // Horizontal 3D box-truss top & bottom chords + vertical/diagonal bracing
      const beamW = spanM + 0.9;
      for (const by of [trussBotY, trussTopY]) {
        for (const bz of [-0.28, 0.28]) {
          steelAcc.appendBox(basis, midU, by, bz, beamW, gCfg.chordSizeM, gCfg.chordSizeM);
        }
      }
      const bays = Math.max(6, Math.round(beamW / gCfg.bayTargetWidthM));
      const bayW = beamW / bays;
      const diagLen = Math.hypot(bayW, gCfg.trussHeightM);
      const diagAngle = Math.atan2(gCfg.trussHeightM, bayW);
      for (let b = 0; b <= bays; b++) {
        const bx = midU - beamW * 0.5 + b * bayW;
        steelAcc.appendBox(
          basis,
          bx,
          (trussBotY + trussTopY) * 0.5,
          0,
          0.08,
          gCfg.trussHeightM,
          0.56
        );
        if (b < bays) {
          const cx = bx + bayW * 0.5;
          const cy = (trussBotY + trussTopY) * 0.5;
          for (const bz of [-0.28, 0.28]) {
            steelAcc.appendBox(
              basis,
              cx,
              cy,
              bz,
              diagLen,
              0.065,
              0.065,
              b % 2 === 0 ? diagAngle : -diagAngle
            );
          }
        }
      }

      // Brushed steel backing box mounted flush to front of truss (+0.34..+0.56m Z)
      steelAcc.appendBox(
        basis,
        boardMidU,
        boardY,
        0.46,
        boardW + 0.14,
        gCfg.boardHeightM + 0.14,
        gCfg.boardDepthM
      );

      const lumY = boardY + gCfg.boardHeightM * 0.5 + 0.22;
      for (const armX of [-boardW * 0.3, 0, boardW * 0.3]) {
        steelAcc.appendBox(
          basis,
          boardMidU + armX,
          lumY,
          0.56 + gCfg.luminaireArmForwardM * 0.5,
          0.07,
          0.07,
          gCfg.luminaireArmForwardM
        );
      }
      luminaireAcc.appendBox(
        basis,
        boardMidU,
        lumY - 0.05,
        0.56 + gCfg.luminaireArmForwardM - 0.08,
        boardW * 0.72,
        gCfg.luminaireBarHeightM,
        gCfg.luminaireBarDepthM
      );

      // High-contrast IRC retroreflective front signboard face
      const tex = makeOverheadSignTexture(sign, anisotropy);
      textures.push(tex);
      const boardGeo = new THREE.PlaneGeometry(boardW, gCfg.boardHeightM);
      geometries.push(boardGeo);
      const boardMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: tex,
        emissiveIntensity: cfg.illumination.daySignEmissive,
        roughness: 0.9,
        metalness: 0.0,
      });
      materials.push(boardMat);
      retroSignMaterials.push(boardMat);

      const boardMesh = new THREE.Mesh(boardGeo, boardMat);
      boardMesh.name = `OSMSignBoard_${sign.id}`;
      const localMat = new THREE.Matrix4().makeTranslation(
        boardMidU,
        boardY,
        0.46 + gCfg.boardDepthM * 0.5 + 0.02
      );
      localMat.premultiply(basis);
      boardMesh.applyMatrix4(localMat);
      group.add(boardMesh);
      meshCount++;
      triangleCount += 2;
    } else if (sign.kind === 'cantilever_board') {
      const cCfg = cfg.cantilever;
      const postU = sign.lateralU;
      const armDir = postU < 0 ? 1 : -1;
      const armReach = clamp(
        sign.forwardWidthM * 0.72,
        cCfg.minArmReachM,
        cCfg.maxArmReachM
      );
      const boardCenterU = postU + armDir * armReach * 0.52;
      const boardCenterY = cCfg.boardBottomClearanceM + cCfg.boardHeightM * 0.5;

      // Plinth + twin vertical mast + horizontal cantilever truss arm
      concreteAcc.appendBox(basis, postU, 0.4, 0, 1.0, 1.0, 1.0);
      steelAcc.appendBox(basis, postU, cCfg.postHeightM * 0.5, 0, 0.3, cCfg.postHeightM, 0.3);
      steelAcc.appendBox(
        basis,
        postU + armDir * armReach * 0.5,
        cCfg.postHeightM - 0.16,
        0,
        armReach,
        0.22,
        0.22
      );
      steelAcc.appendBox(
        basis,
        postU + armDir * armReach * 0.5,
        cCfg.postHeightM - 0.72,
        0,
        armReach * 0.92,
        0.12,
        0.12
      );
      steelAcc.appendBox(
        basis,
        boardCenterU,
        boardCenterY,
        0.12,
        cCfg.boardWidthM + 0.12,
        cCfg.boardHeightM + 0.12,
        cCfg.boardDepthM
      );

      // Luminaire hood above cantilever board
      steelAcc.appendBox(
        basis,
        boardCenterU,
        boardCenterY + cCfg.boardHeightM * 0.5 + 0.18,
        0.65,
        0.07,
        0.07,
        0.95
      );
      luminaireAcc.appendBox(
        basis,
        boardCenterU,
        boardCenterY + cCfg.boardHeightM * 0.5 + 0.14,
        1.05,
        cCfg.boardWidthM * 0.65,
        0.09,
        0.18
      );

      const tex = makeOverheadSignTexture(sign, anisotropy);
      textures.push(tex);
      const boardGeo = new THREE.PlaneGeometry(cCfg.boardWidthM, cCfg.boardHeightM);
      geometries.push(boardGeo);
      const boardMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: tex,
        emissiveIntensity: cfg.illumination.daySignEmissive,
        roughness: 0.9,
        metalness: 0.0,
      });
      materials.push(boardMat);
      retroSignMaterials.push(boardMat);

      const boardMesh = new THREE.Mesh(boardGeo, boardMat);
      boardMesh.name = `OSMCantilever_${sign.id}`;
      const localMat = new THREE.Matrix4().makeTranslation(
        boardCenterU,
        boardCenterY,
        0.12 + cCfg.boardDepthM * 0.5 + 0.02
      );
      localMat.premultiply(basis);
      boardMesh.applyMatrix4(localMat);
      group.add(boardMesh);
      meshCount++;
      triangleCount += 2;
    } else if (sign.kind === 'speed_limit' && sign.speedLimitKmh) {
      const sCfg = cfg.speedLimit;
      steelAcc.appendBox(
        basis,
        sign.lateralU,
        sCfg.poleHeightM * 0.5 - 0.1,
        0,
        sCfg.poleRadiusM * 2,
        sCfg.poleHeightM + 0.2,
        sCfg.poleRadiusM * 2
      );
      const discM = new THREE.Matrix4()
        .makeTranslation(sign.lateralU, sCfg.discCenterHeightM, 0.08)
        .premultiply(basis);
      const bucket = speedInstancesByLimit.get(sign.speedLimitKmh) ?? [];
      bucket.push(discM);
      speedInstancesByLimit.set(sign.speedLimitKmh, bucket);
    } else if (sign.kind === 'km_stone') {
      const kCfg = cfg.kmStone;
      concreteAcc.appendBox(
        basis,
        sign.lateralU,
        0.08,
        0,
        kCfg.widthM + 0.22,
        0.26,
        kCfg.depthM + 0.18
      );
      const tex = makeKmMilestoneTexture(sign, anisotropy);
      textures.push(tex);
      const msGeo = new THREE.BoxGeometry(kCfg.widthM, kCfg.heightM, kCfg.depthM);
      geometries.push(msGeo);
      const msMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: tex,
        emissiveIntensity: cfg.illumination.daySignEmissive * 0.7,
        roughness: 0.52,
      });
      materials.push(msMat);
      retroSignMaterials.push(msMat);

      const msMesh = new THREE.Mesh(msGeo, msMat);
      msMesh.name = `OSMKmStone_${sign.id}`;
      const localMat = new THREE.Matrix4()
        .makeTranslation(sign.lateralU, kCfg.heightM * 0.5 + 0.12, 0)
        .premultiply(basis);
      msMesh.applyMatrix4(localMat);
      group.add(msMesh);
      meshCount++;
      triangleCount += 12;
    } else if (sign.kind === 'chevron' && sign.chevronTurnDir) {
      const chCfg = cfg.chevron;
      steelAcc.appendBox(
        basis,
        sign.lateralU,
        chCfg.poleHeightM * 0.5 - 0.1,
        0,
        0.1,
        chCfg.poleHeightM + 0.2,
        0.1
      );
      const chevM = new THREE.Matrix4()
        .makeTranslation(sign.lateralU, chCfg.boardCenterHeightM, 0.08)
        .premultiply(basis);
      chevronInstances[sign.chevronTurnDir].push(chevM);
    }
  }

  // Emit merged structural meshes (1 draw call each)
  const addMerged = (
    name: string,
    acc: SignGeometryAccumulator,
    mat: THREE.Material,
    castShadow = false
  ) => {
    const geo = acc.toBufferGeometry();
    if (!geo) return;
    geometries.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    meshCount++;
    triangleCount += acc.triangleCount;
  };

  addMerged('OSMSigns_SteelTruss', steelAcc, steelMat, !options.isSoftwareGl);
  addMerged('OSMSigns_ConcretePlinths', concreteAcc, concreteMat, false);
  addMerged('OSMSigns_Luminaires', luminaireAcc, luminaireMat, false);

  // Emit instanced speed limit discs (1 draw call per unique speed value)
  if (speedInstancesByLimit.size > 0) {
    const r = cfg.speedLimit.discRadiusM;
    const discGeo = new THREE.CylinderGeometry(r, r, 0.06, 24);
    discGeo.rotateX(Math.PI / 2);
    const dPos = discGeo.getAttribute('position');
    const dNorm = discGeo.getAttribute('normal');
    const dUv = discGeo.getAttribute('uv');
    for (let i = 0; i < dPos.count; i++) {
      const nz = dNorm.getZ(i);
      if (nz > 0.9) {
        dUv.setXY(i, 0.5 + dPos.getX(i) / (2 * r), 0.5 + dPos.getY(i) / (2 * r));
      } else if (nz < -0.9) {
        dUv.setXY(i, 0.5 - dPos.getX(i) / (2 * r), 0.5 + dPos.getY(i) / (2 * r));
      }
    }
    dUv.needsUpdate = true;
    geometries.push(discGeo);

    for (const [limitKmh, matrices] of speedInstancesByLimit.entries()) {
      const tex = makeSpeedLimitSignTexture(limitKmh, anisotropy);
      textures.push(tex);
      const faceMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: tex,
        emissiveIntensity: cfg.illumination.daySignEmissive,
        roughness: 0.86,
        metalness: 0.0,
      });
      materials.push(faceMat);
      retroSignMaterials.push(faceMat);

      const inst = new THREE.InstancedMesh(
        discGeo,
        [darkMetalMat, faceMat, darkMetalMat],
        matrices.length
      );
      inst.name = `OSMSigns_SpeedLimit_${limitKmh}`;
      for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      group.add(inst);
      meshCount++;
      triangleCount += matrices.length * 96;
    }
  }

  // Emit instanced curve chevrons (at most 2 draw calls: left & right)
  for (const dir of ['left', 'right'] as const) {
    const matrices = chevronInstances[dir];
    if (matrices.length === 0) continue;
    const tex = makeChevronBoardTexture(dir, anisotropy);
    textures.push(tex);
    const chevGeo = new THREE.BoxGeometry(
      cfg.chevron.boardWidthM,
      cfg.chevron.boardHeightM,
      0.07
    );
    geometries.push(chevGeo);
    const chevMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: tex,
      emissiveIntensity: cfg.illumination.daySignEmissive,
      roughness: 0.86,
      metalness: 0.0,
    });
    materials.push(chevMat);
    retroSignMaterials.push(chevMat);

    const inst = new THREE.InstancedMesh(
      chevGeo,
      [darkMetalMat, darkMetalMat, darkMetalMat, darkMetalMat, chevMat, darkMetalMat],
      matrices.length
    );
    inst.name = `OSMSigns_Chevron_${dir}`;
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
    meshCount++;
    triangleCount += matrices.length * 12;
  }

  stats.meshCount = meshCount;
  stats.triangleCount = triangleCount;

  const setNightIllumination = (nightFactor01: number) => {
    const f = clamp(nightFactor01, 0, 1);
    const signE =
      cfg.illumination.daySignEmissive +
      (cfg.illumination.nightSignEmissive - cfg.illumination.daySignEmissive) * f;
    const lumE =
      cfg.illumination.dayLuminaireEmissive +
      (cfg.illumination.nightLuminaireEmissive - cfg.illumination.dayLuminaireEmissive) * f;
    for (const mat of retroSignMaterials) {
      mat.emissiveIntensity = signE;
    }
    luminaireMat.emissiveIntensity = lumE;
  };

  const getCameraPose = (target: OsmSignFocusTarget): OsmSignCameraPose | null => {
    if (signs.length === 0) return null;
    let chosen: OsmPlannedSign | undefined;

    if (typeof target === 'object' && 'signId' in target) {
      chosen = signs.find((s) => s.id === target.signId);
    } else if (typeof target === 'object' && 'index' in target) {
      chosen = signs[clamp(target.index, 0, signs.length - 1)];
    } else if (target === 'sign_blue') {
      chosen =
        signs.find((s) => s.kind === 'overhead_gantry' && s.palette === 'blue') ??
        signs.find((s) => s.palette === 'blue');
    } else if (target === 'sign_green') {
      chosen =
        signs.find((s) => s.kind === 'overhead_gantry' && s.palette === 'green') ??
        signs.find((s) => s.palette === 'green' && s.kind === 'cantilever_board') ??
        signs.find((s) => s.kind === 'overhead_gantry');
    } else if (target === 'sign_cantilever') {
      chosen = signs.find((s) => s.kind === 'cantilever_board') ?? signs[0];
    } else if (target === 'sign_speed') {
      chosen = signs.find((s) => s.kind === 'speed_limit') ?? signs[0];
    } else if (target === 'sign_milestone') {
      chosen = signs.find((s) => s.kind === 'km_stone') ?? signs[0];
    } else if (target === 'sign_chevron') {
      chosen = signs.find((s) => s.kind === 'chevron') ?? signs[0];
    }

    if (!chosen) return null;

    const backM =
      chosen.kind === 'km_stone' || chosen.kind === 'speed_limit'
        ? 9
        : chosen.kind === 'chevron'
          ? 14
          : cfg.cameraFocus.approachBackM;
    const eyeY =
      chosen.kind === 'km_stone'
        ? chosen.y + 1.15
        : chosen.y + cfg.cameraFocus.eyeHeightM;
    const laneOffsetU =
      chosen.kind === 'km_stone' || chosen.kind === 'speed_limit'
        ? chosen.lateralU * 0.55
        : chosen.kind === 'chevron'
          ? chosen.lateralU * 0.35
          : chosen.hasCenterMedian
            ? chosen.forwardMidU
            : 0;

    const pos = new THREE.Vector3(
      chosen.x - chosen.tx * backM + chosen.rx * laneOffsetU,
      eyeY,
      chosen.z - chosen.tz * backM + chosen.rz * laneOffsetU
    );
    const lookY =
      chosen.kind === 'overhead_gantry'
        ? chosen.y + chosen.clearanceM + cfg.gantry.boardHeightM * 0.48
        : chosen.kind === 'cantilever_board'
          ? chosen.y + cfg.cantilever.boardBottomClearanceM + cfg.cantilever.boardHeightM * 0.45
          : chosen.kind === 'speed_limit'
            ? chosen.y + cfg.speedLimit.discCenterHeightM
            : chosen.kind === 'chevron'
              ? chosen.y + cfg.chevron.boardCenterHeightM
              : chosen.y + 0.85;
    const lookU =
      chosen.kind === 'overhead_gantry'
        ? chosen.hasCenterMedian
          ? chosen.forwardMidU
          : 0
        : chosen.kind === 'cantilever_board'
          ? chosen.lateralU + (chosen.lateralU < 0 ? 2.4 : -2.4)
          : chosen.lateralU;

    const lookAt = new THREE.Vector3(
      chosen.x + chosen.rx * lookU,
      lookY,
      chosen.z + chosen.rz * lookU
    );

    return {
      position: pos,
      lookAt,
      label: `${chosen.kind}: ${chosen.shield} (${chosen.title})`,
      signId: chosen.id,
    };
  };

  return {
    group,
    signs,
    stats,
    setNightIllumination,
    getCameraPose,
    dispose: () => {
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
