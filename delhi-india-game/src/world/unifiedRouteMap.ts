/**
 * Resolves Pan-North city requests onto the one detailed RouteNetwork.
 *
 * The Pan-North planner is a city graph; the detailed world is the NH-5 /
 * GT-road corridor. Historically a non-Kasauli request threw the detailed world
 * away and rebuilt four coarse pan legs. This module instead finds the matching
 * canonical segment path, so Gurugram→Shimla, Gurugram→Kasauli, Delhi→Amritsar
 * and the rest of the spine all drive the same persistent world with the same
 * spline sampling, terrain, landmarks and materials.
 */

import {
  interpolatePanRouteAtU,
  type CustomPanRoutePlan,
  type PanRouteSegmentDef,
} from './panNorthIndiaRoute';
import {
  RouteNetwork,
  type RoadSegmentRuntime,
  type SelectableDestinationId,
} from './routeGraph';

export interface CityAnchor {
  /** Canonical segments tried in order when departing this city. */
  segmentIds: string[];
  destinationId?: SelectableDestinationId;
}

/**
 * Cities that physically exist in the detailed network. `segmentIds[0]` is the
 * best arrival target; extra ids are departure fallbacks (e.g. Kasauli is a
 * spur, so leaving it starts from the Dharampur junction).
 */
export const CANONICAL_CITY_ANCHORS: Record<string, CityAnchor> = {
  gurugram: { segmentIds: ['spr_gurugram'], destinationId: 'gurugram_cyberhub' },
  delhi: { segmentIds: ['uer_ii'], destinationId: 'delhi_ncr' },
  chandigarh: {
    segmentIds: ['chandigarh_jan_marg', 'chandigarh_dakshin_marg', 'chandigarh_madhya_marg'],
    destinationId: 'chandigarh_s17',
  },
  kasauli: {
    segmentIds: ['kasauli_old_mall', 'nh5_dharampur_kumarhatti'],
    destinationId: 'kasauli_ridge',
  },
  shimla: { segmentIds: ['nh5_narkanda'], destinationId: 'shimla_ridge' },
  narkanda: { segmentIds: ['nh5_narkanda'], destinationId: 'nh5_narkanda' },
  rampur: { segmentIds: ['nh5_rampur_bushahr'], destinationId: 'rampur_bushahr' },
  amritsar: { segmentIds: ['amritsar_nh44'], destinationId: 'amritsar_golden' },
  dehradun: { segmentIds: ['uttarakhand_dehradun'] },
};

export interface UnifiedRouteResolution {
  plan: CustomPanRoutePlan;
  /** Canonical segment ids in driving order. */
  path: string[];
  startSegmentId: string;
  endSegmentId: string;
  destinationId?: SelectableDestinationId;
  /** Total real-world kilometres along the resolved path. */
  corridorKm: number;
}

function toPanSegment(seg: RoadSegmentRuntime): PanRouteSegmentDef {
  const stride = Math.max(1, Math.floor(seg.samples.length / 160));
  const points: [number, number, number][] = [];
  for (let i = 0; i < seg.samples.length; i += stride) {
    const p = seg.samples[i].position;
    points.push([p.x, p.y, p.z]);
  }
  const last = seg.samples[seg.samples.length - 1]?.position;
  if (last) {
    const tail = points[points.length - 1];
    if (!tail || tail[0] !== last.x || tail[2] !== last.z) points.push([last.x, last.y, last.z]);
  }
  return {
    id: seg.id,
    name: seg.name,
    region: seg.region,
    roadClass: seg.roadClass,
    realKm: seg.realKm,
    speedLimitKmh: seg.speedLimitKmh,
    width: seg.width,
    hasMedian: seg.hasMedian,
    elevated: seg.elevated,
    flyoverCrossings: seg.flyoverCrossings,
    yInterchange: false,
    gpsStart: seg.gpsStart,
    gpsEnd: seg.gpsEnd,
    elevStartM: seg.elevStartM,
    elevEndM: seg.elevEndM,
    points,
    features: seg.features,
    signs: seg.signs,
    nextOptions: seg.nextOptions,
    simSpeedScale: seg.simSpeedScale,
    geoPoints: seg.geoPoints,
  };
}

function routeBetween(
  network: RouteNetwork,
  startIds: string[],
  endIds: string[]
): { path: string[]; startSegmentId: string } | null {
  for (const start of startIds) {
    for (const end of endIds) {
      if (!network.segments.has(start) || !network.segments.has(end)) continue;
      const result = network.solveAStarCorridorRoute(start, end, 'fastest');
      if (result && result.path.length > 0) return { path: result.path, startSegmentId: start };
    }
  }
  return null;
}

/**
 * Returns a plan whose segment list is the canonical path, or null when either
 * city has no detailed segment (the caller then keeps its legacy branch).
 */
export function resolveUnifiedPanRoute(
  plan: CustomPanRoutePlan,
  network: RouteNetwork
): UnifiedRouteResolution | null {
  const startAnchor = CANONICAL_CITY_ANCHORS[plan.start.id];
  const endAnchor = CANONICAL_CITY_ANCHORS[plan.end.id];
  if (!startAnchor || !endAnchor) return null;
  const resolved = routeBetween(network, startAnchor.segmentIds, endAnchor.segmentIds);
  if (!resolved || resolved.path.length === 0) return null;

  const pathSegments = resolved.path.map((id) => network.getSegment(id));
  const segments = pathSegments.map(toPanSegment);
  const corridorKm = segments.reduce((sum, seg) => sum + seg.realKm, 0);
  let elevationGainM = 0;
  let peakElevationM = segments[0]?.elevStartM ?? plan.peakElevationM;
  for (const seg of segments) {
    elevationGainM += Math.max(0, seg.elevEndM - seg.elevStartM);
    peakElevationM = Math.max(peakElevationM, seg.elevStartM, seg.elevEndM);
  }

  const unified: CustomPanRoutePlan = {
    ...plan,
    isCanonicalGurugramKasauli: plan.start.id === 'gurugram' && plan.end.id === 'kasauli',
    segments,
    roadKm: Number(corridorKm.toFixed(2)),
    peakElevationM: Math.round(peakElevationM),
    elevationGainM: Math.round(elevationGainM),
    samples: [0, 0.25, 0.5, 0.75, 1].map((u) => interpolatePanRouteAtU(plan.start, plan.end, u)),
    corridorHeadline: pathSegments.map((seg) => seg.name).join(' → '),
    alternateEnd: undefined,
    alternateFrom: undefined,
    alternateRealKm: undefined,
  };
  return {
    plan: unified,
    path: resolved.path,
    startSegmentId: resolved.startSegmentId,
    endSegmentId: resolved.path[resolved.path.length - 1],
    destinationId: endAnchor.destinationId,
    corridorKm,
  };
}

/** Cities that share the detailed world. */
export function canonicalCityIds(): string[] {
  return Object.keys(CANONICAL_CITY_ANCHORS);
}
