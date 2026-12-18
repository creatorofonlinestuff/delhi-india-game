import type { OsmSampledPath } from '../world/osmRoadBuilder';
import type { NormalizedRouteData } from '../world/routeSchema';
import type { RouteNetwork } from '../world/routeGraph';
import type { TrafficVehicleState } from './vehiclePhysics';

export interface HighwayTrafficCameraSpec {
  id: string;
  code: string;
  label: string;
  highwayTag: string;
  segmentId: string;
  t: number;
  kmMark: number;
  elevationM: number;
  sideSign: -1 | 1;
  mountHeightM: number;
  lookDirection: -1 | 1; // -1 = faces oncoming northbound traffic, +1 = faces departing traffic
}

export interface TrafficCameraPose {
  id: string;
  code: string;
  label: string;
  highwayTag: string;
  kmMark: number;
  elevationM: number;
  segmentId: string;
  s: number;
  position: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
  trackedVehicleId: number | null;
  nearbyVehicleCount: number;
  avgFlowKmh: number;
}

export const HIGHWAY_TRAFFIC_CAMERAS: HighwayTrafficCameraSpec[] = [
  {
    id: 'cam_gurugram_spr',
    code: 'CAM-01',
    label: 'Gurugram SPR · Tata Primanti',
    highwayTag: 'SPR / NH-48',
    segmentId: 'spr_gurugram',
    t: 0.16,
    kmMark: 2,
    elevationM: 225,
    sideSign: 1,
    mountHeightM: 7.4,
    lookDirection: 1,
  },
  {
    id: 'cam_dwarka_expy',
    code: 'CAM-02',
    label: 'Dwarka Expy · Bijwasan Viaduct',
    highwayTag: 'NE-101 / UER-II',
    segmentId: 'dwarka_expy',
    t: 0.58,
    kmMark: 26,
    elevationM: 226,
    sideSign: -1,
    mountHeightM: 8.2,
    lookDirection: -1,
  },
  {
    id: 'cam_kmp_toll',
    code: 'CAM-03',
    label: 'KMP Western Peripheral · NE-5 Merge',
    highwayTag: 'KMP E-09',
    segmentId: 'nh9_to_kmp',
    t: 0.48,
    kmMark: 96,
    elevationM: 224,
    sideSign: 1,
    mountHeightM: 8.0,
    lookDirection: -1,
  },
  {
    id: 'cam_nh152d_plains',
    code: 'CAM-04',
    label: 'NH-152D Trans-Haryana Plains',
    highwayTag: 'NH-152D',
    segmentId: 'delhi_katra_trans_haryana',
    t: 0.52,
    kmMark: 184,
    elevationM: 242,
    sideSign: -1,
    mountHeightM: 7.8,
    lookDirection: 1,
  },
  {
    id: 'cam_pinjore_nh5',
    code: 'CAM-05',
    label: 'Pinjore–Parwanoo NH-5 Foothills',
    highwayTag: 'NH-5',
    segmentId: 'pinjore_nh5',
    t: 0.44,
    kmMark: 358,
    elevationM: 585,
    sideSign: 1,
    mountHeightM: 7.5,
    lookDirection: -1,
  },
  {
    id: 'cam_kasauli_pine',
    code: 'CAM-06',
    label: 'Dharampur–Kasauli Pine Switchback',
    highwayTag: 'NH-5 Ridge',
    segmentId: 'himalayan_expy_dharampur',
    t: 0.60,
    kmMark: 374,
    elevationM: 1220,
    sideSign: -1,
    mountHeightM: 7.2,
    lookDirection: -1,
  },
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes elevated highway CCTV mast camera pose & live traffic target tracking
 * for any checkpoint along the NCR -> Kasauli RouteNetwork.
 */
export function computeTrafficCameraPose(
  spec: HighwayTrafficCameraSpec,
  network: RouteNetwork,
  traffic: ReadonlyArray<TrafficVehicleState>
): TrafficCameraPose {
  const seg = network.getSegment(spec.segmentId);
  const s = clamp(spec.t, 0.05, 0.95) * seg.worldLength;
  const pt = network.sampleAtS(seg.id, s);
  const surf = network.getRoadSurfaceOffsetY(seg.id, s);

  const lateralDist = seg.width * 0.5 - 0.85;
  const camX = pt.position.x + pt.right.x * spec.sideSign * lateralDist + pt.tangent.x * spec.lookDirection * 0.85;
  const camY = pt.position.y + surf.dy + spec.mountHeightM - 1.25;
  const camZ = pt.position.z + pt.right.z * spec.sideSign * lateralDist + pt.tangent.z * spec.lookDirection * 0.85;

  // Base highway look point (~48m ahead or upstream along carriageway)
  const lookS = clamp(s + spec.lookDirection * 48, 4, Math.max(8, seg.worldLength - 4));
  const lookPt = network.sampleAtS(seg.id, lookS);
  const lookSurf = network.getRoadSurfaceOffsetY(seg.id, lookS);

  let lookX = lookPt.position.x;
  let lookY = lookPt.position.y + lookSurf.dy + 1.3;
  let lookZ = lookPt.position.z;

  // Inspect live AI traffic within 180m of the CCTV camera
  const nearby: Array<{ v: TrafficVehicleState; dist: number }> = [];
  for (const v of traffic) {
    const dx = v.worldPosition.x - camX;
    const dy = v.worldPosition.y - (pt.position.y + surf.dy);
    const dz = v.worldPosition.z - camZ;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 185) {
      nearby.push({ v, dist });
    }
  }
  nearby.sort((a, b) => a.dist - b.dist);

  let trackedVehicleId: number | null = null;
  if (nearby.length > 0) {
    const lead = nearby[0].v;
    trackedVehicleId = lead.id;
    // Gently pan toward nearest approaching vehicle while keeping highway lane anchor
    lookX = lookX * 0.35 + lead.worldPosition.x * 0.65;
    lookY = lookY * 0.35 + (lead.worldPosition.y + 1.1) * 0.65;
    lookZ = lookZ * 0.35 + lead.worldPosition.z * 0.65;
  }

  const avgFlowKmh =
    nearby.length > 0
      ? Math.round(
          nearby.reduce((sum, item) => sum + Math.abs(item.v.targetSpeedKmh), 0) /
            nearby.length
        )
      : Math.round(seg.speedLimitKmh * 0.78);

  return {
    id: spec.id,
    code: spec.code,
    label: spec.label,
    highwayTag: spec.highwayTag,
    kmMark: spec.kmMark,
    elevationM: spec.elevationM,
    segmentId: spec.segmentId,
    s,
    position: { x: camX, y: camY, z: camZ },
    lookAt: { x: lookX, y: lookY, z: lookZ },
    trackedVehicleId,
    nearbyVehicleCount: nearby.length,
    avgFlowKmh,
  };
}

/**
 * Computes elevated CCTV camera pose on a dynamically loaded OSM corridor route
 * when inspecting OpenStreetMap routes in headless/sandbox mode.
 */
export function computeOsmTrafficCameraPose(
  camIndex: number,
  paths: ReadonlyArray<OsmSampledPath>,
  route: NormalizedRouteData
): TrafficCameraPose | null {
  const primary = paths.find((p) => !p.isRamp && p.samples.length >= 4) ?? paths[0];
  if (!primary || primary.samples.length < 4) return null;

  const fracs = [0.08, 0.25, 0.42, 0.58, 0.74, 0.90];
  const idxSafe = ((camIndex % fracs.length) + fracs.length) % fracs.length;
  const spec = HIGHWAY_TRAFFIC_CAMERAS[idxSafe];
  let sampleIdx = clamp(
    Math.floor(fracs[idxSafe] * (primary.samples.length - 1)),
    1,
    primary.samples.length - 2
  );

  // Never mount an outdoor CCTV feed inside a covered tunnel span
  if (primary.samples[sampleIdx].tunnel) {
    const outsideIdx = primary.samples.findIndex(
      (s, idx) => !s.tunnel && Math.abs(idx - sampleIdx) <= 25
    );
    if (outsideIdx >= 0) sampleIdx = outsideIdx;
  }

  const sample = primary.samples[sampleIdx];
  const lookIdx = clamp(
    sampleIdx + spec.lookDirection * 6,
    0,
    primary.samples.length - 1
  );
  const ahead = primary.samples[lookIdx];
  const sideOffset = sample.roadWidthM * 0.5 - 0.8;

  const absElevM = Math.round(route.origin.elevM + sample.y);
  const kmMark = Number((sample.sM / 1000).toFixed(1));

  return {
    id: `osm_${spec.id}`,
    code: spec.code,
    label: `${primary.name} · ${kmMark} km`,
    highwayTag: sample.highway.toUpperCase(),
    kmMark,
    elevationM: absElevM,
    segmentId: primary.id,
    s: sample.sM,
    position: {
      x: sample.x + sample.rx * spec.sideSign * sideOffset + sample.tx * spec.lookDirection * 0.85,
      y: sample.y + spec.mountHeightM - 1.25,
      z: sample.z + sample.rz * spec.sideSign * sideOffset + sample.tz * spec.lookDirection * 0.85,
    },
    lookAt: {
      x: ahead.x,
      y: ahead.y + 1.2,
      z: ahead.z,
    },
    trackedVehicleId: null,
    nearbyVehicleCount: 0,
    avgFlowKmh: Math.round(sample.maxspeedKmh * 0.8),
  };
}
