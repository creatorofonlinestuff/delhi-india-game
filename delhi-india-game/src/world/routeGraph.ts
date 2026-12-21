import * as THREE from 'three';
import {
  AStarEdgeInput,
  AStarNodeHeuristic,
  AStarResult,
  compute3dSurfaceDistanceM,
  computeSignedCurvature2D,
  findAStarRoute,
  haversineKm,
  RoutePriorityPreset,
  vincentyKm,
} from '../sim/mathModels';
import {
  sampleBakedTerrainHeightM,
  samplePanTerrainHeightM,
} from './terrainBake';
import { bishopFrames, getRoadCorridorClearance } from './bishopRoadMesh';
import {
  getPanRouteCityPath,
  interpolatePanRouteAtU,
  panRegionalElevationM,
  type CustomPanRoutePlan,
  type PanCity,
  type PanInterpolatedSample,
} from './panNorthIndiaRoute';

export type RoadClass =
  | 'urban'
  | 'expressway'
  | 'connector'
  | 'gt_road'
  | 'hill_nahan'
  | 'hill_myst';

export type FeatureKind =
  | 'toll'
  | 'speed_breaker'
  | 'bounce'
  | 'rest_stop'
  | 'dhaba'
  | 'landmark';

export interface RoadFeature {
  id: string;
  kind: FeatureKind;
  name: string;
  /** Normalized progress along segment [0, 1] */
  t: number;
  /** World length of bounce/zone if applicable */
  spanMeters?: number;
}

export interface RoadSign {
  t: number;
  title: string;
  subtitle: string;
  shield?: string;
  /** Optional IRC-67 multi-destination rows for expressway gantries */
  destinations?: Array<{ arrow: string; place: string; km: string }>;
  /** Optional sign face colour (defaults to NH blue '#0b4ea2'; use '#0b6b3a' for green gantries) */
  bgHex?: string;
}

export interface JunctionOption {
  targetSegmentId: string;
  direction: 'straight' | 'left' | 'right';
  label: string;
  recommended?: boolean;
}

export type StreetLightStyle =
  | 'urban_double'
  | 'dwarka_octa'
  | 'kmp_swept_y'
  | 'ne5_angular_t'
  | 'nh152d_slim'
  | 'gt_amber_sodium'
  | 'chd_dakshin_mast'
  | 'chd_gooseneck'
  | 'hill_bracket';

export type InterchangeStyle =
  | 'cd_cloverleaf'
  | 'cloverleaf'
  | 'parclo'
  | 'spui'
  | 'diamond'
  | 'trumpet'
  | 'directional_t'
  | 'roundabout_interchange';

export interface TunnelDef {
  id: string;
  name: string;
  tStart: number;
  tEnd: number;
  hasRailwayParallel?: boolean;
}

export interface ThroughContinuationSpec {
  end: 'start' | 'end';
  lengthM: number;
  label?: string;
}

export interface FlyoverCrossing {
  t: number;
  label: string;
  angleDeg?: number;
  width?: number;
  clearanceY?: number;
  interchangeStyle?: InterchangeStyle;
  skipLoopQuadrants?: number[];
}

export interface RoundaboutDef {
  t: number;
  radius: number;
  name: string;
}

export interface RoadSegmentDef {
  id: string;
  name: string;
  region: string;
  roadClass: RoadClass;
  realKm: number;
  speedLimitKmh: number;
  /** World speed multiplier calibrating leg pacing to ~5-6 min variable-scale journey */
  simSpeedScale?: number;
  geoPoints?: import('./geographicRoute').GeoPoint[];
  streetLightStyle?: StreetLightStyle;
  surfaceVariant?: 'expressway' | 'gt_road' | 'urban' | 'hill' | 'loop_ramp' | 'exit_slip';
  bankAngle?: number;
  width: number;
  hasMedian: boolean;
  elevated: boolean;
  hasHeritageRailway?: boolean;
  /** Real-world GPS start/end [lat, lon] and elevation in meters ASL */
  gpsStart: [number, number];
  gpsEnd: [number, number];
  elevStartM: number;
  elevEndM: number;
  /** Control points in 3D world space [x, y, z] */
  points: [number, number, number][];
  features: RoadFeature[];
  signs: RoadSign[];
  flyoverCrossings?: FlyoverCrossing[];
  tunnels?: TunnelDef[];
  roundabouts?: RoundaboutDef[];
  throughContinuations?: ThroughContinuationSpec[];
  nextOptions: JunctionOption[];
}

export interface SampledPoint {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  s: number;
  t: number;
  kappa: number;
}

/**
 * Replaces the naive `cross(tangent, worldUp)` cross-section with
 * rotation-minimising Bishop frames driven by the sampled Menger curvature.
 * This is the live-world road frame: the normal cannot flip 180° at an
 * inflection, and the frame carries the clothoid superelevation for the
 * segment's design speed.
 */
export function applyBishopRoadFrames(samples: SampledPoint[], designSpeedKmh = 70): void {
  if (samples.length === 0) return;
  const centerline = samples.map((sample) => ({
    x: sample.position.x,
    y: sample.position.y,
    z: sample.position.z,
  }));
  const frames = bishopFrames(
    centerline,
    samples.map((sample) => sample.kappa),
    { designSpeedKmh }
  );
  for (let i = 0; i < samples.length; i++) {
    const frame = frames[i];
    if (!frame) continue;
    samples[i].right.set(frame.right.x, frame.right.y, frame.right.z).normalize();
  }
}

/**
 * Signed corridor clearance (metres) at a world XZ point for one sampled road:
 * positive on the carriageway/shoulder, negative in the cliff face. Terrain
 * chunks use this to carve the road bed instead of clipping through it.
 *
 * Note: `bishopRoadMesh.getRoadCorridorClearance` is signed the other way for
 * historical reasons (negative inside the corridor). This wrapper normalises
 * to the gameplay convention used by the terrain carve and the HUD.
 */
export function segmentCorridorClearance(
  samples: readonly SampledPoint[],
  x: number,
  z: number,
  carriagewayHalfWidthM = 5.5,
  shoulderM = 1.5
): number {
  if (samples.length === 0) return Number.POSITIVE_INFINITY;
  const centerline = samples.map((sample) => ({
    x: sample.position.x,
    y: sample.position.y,
    z: sample.position.z,
  }));
  return -getRoadCorridorClearance(x, z, centerline, carriagewayHalfWidthM + shoulderM);
}

export interface RoadSegmentRuntime extends RoadSegmentDef {
  curve: THREE.CatmullRomCurve3;
  worldLength: number;
  samples: SampledPoint[];
  aerialKm: number;
  surfaceKm: number;
  avgGradientPct: number;
  prevOptions: JunctionOption[];
}

export interface LandmarkJump {
  id: string;
  label: string;
  segmentId: string;
  t: number;
  odometerKmHint: number;
}

export interface GpsReading {
  lat: number;
  lon: number;
  elevationM: number;
}

export interface DestinationEstimate {
  id: string;
  label: string;
  roadKmRemaining: number;
  aerialKmRemaining: number;
  climbRemainingM: number;
  etaMin: number;
  targetElevationM: number;
}

export const TATA_MYST_WORLD_POS: [number, number, number] = [460, 294, -20920];
export const KASAULI_RIDGE_WORLD_POS: [number, number, number] = [140, 298, -20760];
export const ORIGIN_GPS: [number, number] = [28.4065, 77.0319];
export const TATA_MYST_GPS: [number, number] = [30.8443, 77.0444];
export const KASAULI_RIDGE_GPS: [number, number] = [30.8984, 76.9652];
export const SPAWN_S_METERS = 18;

export function computeHaversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  return haversineKm(lat1, lon1, lat2, lon2);
}

export const TATA_MYST_HAVERSINE_KM = haversineKm(
  ORIGIN_GPS[0],
  ORIGIN_GPS[1],
  TATA_MYST_GPS[0],
  TATA_MYST_GPS[1]
);

export const KASAULI_RIDGE_VINCENTY_KM = vincentyKm(
  ORIGIN_GPS[0],
  ORIGIN_GPS[1],
  KASAULI_RIDGE_GPS[0],
  KASAULI_RIDGE_GPS[1]
);

export const AERIAL_GURUGRAM_TO_KASAULI_KM = Number(TATA_MYST_HAVERSINE_KM.toFixed(1));

// Geographically true North India corridor (North = -Z, East = +X, Elevation = +Y)
// Origin (0, 0, 0) = Tata Primanti, Sector 72 Gurugram (28.4065° N, 77.0319° E)
const RAW_SEGMENTS: RoadSegmentDef[] = [
  {
    id: 'spr_gurugram',
    name: 'SPR (Southern Peripheral Rd)',
    region: 'Tata Primanti Sec 72 – Vatika Chowk, Gurugram',
    roadClass: 'urban',
    realKm: 5.0,
    speedLimitKmh: 75,
    simSpeedScale: 1.2,
    streetLightStyle: 'urban_double',
    width: 22,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.4065, 77.0319],
    gpsEnd: [28.4235, 76.9962],
    elevStartM: 225,
    elevEndM: 228,
    points: [
      [0, 0, 0],
      [0, 0.4, -160],
      [-55, 1.0, -320],
      [-140, 1.6, -450],
      [-230, 2.2, -570],
    ],
    features: [
      { id: 'white_bldg', kind: 'landmark', name: 'Tata Primanti (Sector 72 Start)', t: 0.04 },
      { id: 'spr_breaker_1', kind: 'speed_breaker', name: 'SPR Sector 72 Rumble', t: 0.44 },
    ],
    signs: [
      {
        t: 0.72,
        shield: 'NH-248BB',
        title: 'Dwarka Expressway',
        subtitle: 'Elevated 8-Lane Corridor',
        destinations: [
          { arrow: '↑', place: 'DWARKA EXPY / UER-II / IGI', km: '3 km' },
          { arrow: '↗', place: 'SOHNA / NH-48 JAIPUR', km: '4 km' },
        ],
      },
    ],
    flyoverCrossings: [
      {
        t: 0.60,
        label: 'Vatika Chowk Cloverleaf Overpass',
        angleDeg: 82,
        width: 17,
        clearanceY: 11.4,
        interchangeStyle: 'cloverleaf',
      },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 460, label: 'SPR Straight toward Sohna / Golf Course Ext' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'dwarka_expy',
        direction: 'straight',
        label: 'Dwarka Expressway (NH-248BB)',
        recommended: true,
      },
    ],
  },
  {
    id: 'dwarka_expy',
    name: 'Dwarka Expressway (NH-248BB)',
    region: 'Gurugram – Bijwasan – Delhi Border',
    roadClass: 'expressway',
    realKm: 24.0,
    speedLimitKmh: 120,
    simSpeedScale: 1.55,
    streetLightStyle: 'dwarka_octa',
    width: 28,
    hasMedian: true,
    elevated: true,
    gpsStart: [28.4235, 76.9962],
    gpsEnd: [28.545, 77.0385],
    elevStartM: 228,
    elevEndM: 229,
    points: [
      [-230, 2.2, -570],
      [-340, 3.8, -780],
      [-450, 5.4, -1060],
      [-510, 6.8, -1400],
      [-475, 7.8, -1760],
      [-410, 8.6, -2120],
      [-350, 9.0, -2460],
    ],
    features: [
      { id: 'dwarka_bounce_1', kind: 'bounce', name: 'Single-Pier Viaduct Expansion Wave', t: 0.28, spanMeters: 105 },
      { id: 'dwarka_breaker_1', kind: 'speed_breaker', name: 'Bijwasan Toll Approach Strips', t: 0.50 },
      { id: 'dwarka_toll', kind: 'toll', name: 'Bijwasan 34-Lane Plaza', t: 0.56 },
      { id: 'dwarka_bounce_2', kind: 'bounce', name: 'IGI Tunnel Approach Deck', t: 0.80, spanMeters: 105 },
    ],
    signs: [
      {
        t: 0.16,
        shield: 'NH-248BB',
        title: 'Dwarka Expressway',
        subtitle: '8-Lane Single-Pier Viaduct · 120 km/h',
        destinations: [
          { arrow: '↑', place: 'BIJWASAN / UER-II DELHI', km: '14 km' },
          { arrow: '↗', place: 'IGI AIRPORT T3 TUNNEL', km: '19 km' },
        ],
      },
      {
        t: 0.88,
        shield: 'UER-II',
        title: 'Urban Extension Rd II',
        subtitle: 'Outer Delhi Ring · NH-9 / KMP / GT Rd',
        destinations: [
          { arrow: '↑', place: 'UER-II · MUNDKA · NH-9', km: '2 km' },
          { arrow: '↗', place: 'DHAULA KUAN / NH-48', km: '9 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.36, label: 'Basai C-D Cloverleaf Crossway', angleDeg: 90, width: 18, clearanceY: 13.8, interchangeStyle: 'cd_cloverleaf' },
      { t: 0.72, label: 'IGI Airport T3 Directional-T Stack', angleDeg: -74, width: 16, clearanceY: 15.2, interchangeStyle: 'directional_t' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 480, label: 'IGI T3 Tunnel / Shiv Murti Mahipalpur' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'uer_ii',
        direction: 'straight',
        label: 'UER II (Outer Delhi Ring)',
        recommended: true,
      },
    ],
  },
  {
    id: 'uer_ii',
    name: 'UER II (NH-344M Delhi)',
    region: 'Dwarka – Najafgarh – Mundka, Delhi',
    roadClass: 'expressway',
    realKm: 26.0,
    speedLimitKmh: 100,
    simSpeedScale: 1.45,
    streetLightStyle: 'dwarka_octa',
    width: 26,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.545, 77.0385],
    gpsEnd: [28.685, 77.018],
    elevStartM: 229,
    elevEndM: 230,
    points: [
      [-350, 9.0, -2460],
      [-305, 9.0, -2740],
      [-295, 9.0, -3060],
      [-360, 9.0, -3400],
      [-450, 9.0, -3720],
    ],
    features: [
      { id: 'uer_bounce', kind: 'bounce', name: 'Najafgarh Drain Flyover Dip', t: 0.44, spanMeters: 92 },
      { id: 'uer_rest', kind: 'rest_stop', name: 'Delhi UER-II Wayside Plaza', t: 0.68 },
    ],
    signs: [
      {
        t: 0.28,
        shield: 'NH-344M',
        title: 'UER II Outer Delhi',
        subtitle: '6-Lane Controlled Access · 100 km/h',
        destinations: [
          { arrow: '↑', place: 'MUNDKA · NH-9 · KMP', km: '16 km' },
          { arrow: '↗', place: 'ALIPUR GT RD / DEHRADUN', km: '28 km' },
        ],
      },
      {
        t: 0.85,
        shield: 'NH-9 / KGP',
        title: 'Delhi Expressway Split',
        subtitle: 'Choose NH-9 West or Alipur / KGP East',
        destinations: [
          { arrow: '↑', place: 'NH-9 CONNECTOR → KMP', km: '12 km' },
          { arrow: '→', place: 'ALIPUR GT RD / KGP EPE', km: '18 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.24, label: 'Delhi Metro Blue Line Diamond', angleDeg: 86, width: 12, clearanceY: 9.4, interchangeStyle: 'diamond' },
      { t: 0.62, label: 'Nangloi–Najafgarh SPUI Plaza', angleDeg: -88, width: 18, clearanceY: 8.6, interchangeStyle: 'spui' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 480, label: 'UER-II Northbound Straight toward Alipur NH-44' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'uer_nh9_connector',
        direction: 'straight',
        label: 'UER II → NH-9 Connector (8s)',
        recommended: true,
      },
      {
        targetSegmentId: 'kgp_uttarakhand',
        direction: 'right',
        label: 'Alipur / KGP → Uttarakhand & GT Rd',
        recommended: false,
      },
      {
        targetSegmentId: 'uer2_kgp_cloverleaf_loop',
        direction: 'left',
        label: 'Cloverleaf Banked Loop → KGP / Uttarakhand',
        recommended: false,
      },
    ],
  },
  {
    id: 'uer2_kgp_cloverleaf_loop',
    name: 'UER-II / KGP Cloverleaf Banked Loop',
    region: 'Mundka – Alipur Outer Delhi Interchange',
    roadClass: 'connector',
    realKm: 2.2,
    speedLimitKmh: 65,
    simSpeedScale: 0.9,
    streetLightStyle: 'dwarka_octa',
    surfaceVariant: 'loop_ramp',
    bankAngle: 0.16,
    width: 11,
    hasMedian: false,
    elevated: true,
    gpsStart: [28.685, 77.018],
    gpsEnd: [28.689, 77.024],
    elevStartM: 230,
    elevEndM: 231,
    points: [
      [-450, 9.0, -3720],
      [-515, 11.2, -3655],
      [-560, 13.8, -3725],
      [-525, 15.6, -3825],
      [-430, 14.2, -3845],
      [-375, 11.4, -3765],
      [-450, 9.0, -3720],
    ],
    features: [],
    signs: [
      {
        t: 0.35,
        shield: 'CLOVERLEAF',
        title: 'UER-II 270° Banked Cloverleaf',
        subtitle: 'Superelevated Ramp · Speed Limit 65 km/h',
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'kgp_uttarakhand',
        direction: 'straight',
        label: 'Merge KGP / Delhi–Dehradun Expy',
        recommended: true,
      },
      {
        targetSegmentId: 'uer_nh9_connector',
        direction: 'left',
        label: 'UER II → NH-9 Connector',
        recommended: false,
      },
    ],
  },
  {
    id: 'kgp_uttarakhand',
    name: 'KGP (EPE) & Delhi–Dehradun Expy',
    region: 'East Delhi – Baghpat – Saharanpur – Dehradun Corridor',
    roadClass: 'expressway',
    realKm: 268.0,
    speedLimitKmh: 115,
    simSpeedScale: 2.35,
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.685, 77.018],
    gpsEnd: [30.115, 76.82],
    elevStartM: 230,
    elevEndM: 280,
    points: [
      [-450, 9.0, -3720],
      [-50, 9.2, -3980],
      [340, 9.6, -4550],
      [620, 10.0, -5600],
      [740, 10.5, -7200],
      [660, 11.0, -9000],
      [340, 11.4, -10800],
      [-80, 11.8, -12400],
      [-620, 12.0, -14100],
      [-640, 12.2, -15800],
    ],
    features: [
      { id: 'kgp_toll', kind: 'toll', name: 'KGP Eastern Peripheral Toll', t: 0.22 },
      { id: 'kgp_rest', kind: 'rest_stop', name: 'Yamuna–Saharanpur Wayside Plaza', t: 0.52 },
      { id: 'uk_vista', kind: 'landmark', name: 'Mussoorie & Uttarakhand Range Vista', t: 0.68 },
    ],
    signs: [
      {
        t: 0.16,
        shield: 'NE-2 / DEH',
        title: 'KGP · Delhi–Dehradun Corridor',
        subtitle: 'Eastern Peripheral & Uttarakhand Foothills',
        destinations: [
          { arrow: '↑', place: 'YAMUNANAGAR · PAONTA · SAHA', km: '98 km' },
          { arrow: '↗', place: 'DEHRADUN · RISHIKESH · HARIDWAR', km: '165 km' },
        ],
      },
      {
        t: 0.88,
        shield: 'NH-44 / 152',
        title: 'Ambala – Chandigarh Link',
        subtitle: 'Merge North towards Zirakpur & Chandigarh',
        destinations: [
          { arrow: '↑', place: 'ZIRAKPUR · CHANDIGARH', km: '24 km' },
          { arrow: '↗', place: 'PARWANOO · KASAULI', km: '58 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.34, label: 'Delhi–Meerut Expy (NE-3) Trumpet', angleDeg: 90, width: 20, clearanceY: 8.8, interchangeStyle: 'trumpet' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'zirakpur_chd_border',
        direction: 'straight',
        label: 'Zirakpur Bypass → NH-5 Kasauli',
        recommended: true,
      },
      {
        targetSegmentId: 'uttarakhand_dehradun',
        direction: 'right',
        label: 'Right: Delhi–Dehradun Expy → Uttarakhand',
        recommended: false,
      },
      {
        targetSegmentId: 'chandigarh_dakshin_marg',
        direction: 'left',
        label: 'Chandigarh Dakshin Marg → Sector 17',
        recommended: false,
      },
    ],
  },
  {
    id: 'uer_nh9_connector',
    name: 'UER II – NH 9 Connector',
    region: 'Mundka – Tikri Border – Bahadurgarh',
    roadClass: 'connector',
    realKm: 12.0,
    speedLimitKmh: 85,
    simSpeedScale: 1.9,
    streetLightStyle: 'dwarka_octa',
    width: 22,
    hasMedian: true,
    elevated: true,
    gpsStart: [28.685, 77.018],
    gpsEnd: [28.698, 76.912],
    elevStartM: 230,
    elevEndM: 232,
    points: [
      [-450, 9.0, -3720],
      [-580, 9.2, -3880],
      [-740, 9.4, -4040],
      [-920, 9.6, -4200],
    ],
    features: [
      { id: 'conn_breaker', kind: 'speed_breaker', name: 'Bahadurgarh Interchange Rumble', t: 0.82 },
    ],
    signs: [
      {
        t: 0.54,
        shield: 'NH-9',
        title: 'NH-9 Rohtak Highway',
        subtitle: '8-Second Express Link to KMP Western Peripheral',
        destinations: [
          { arrow: '↑', place: 'BAHADURGARH · KMP EXPY', km: '8 km' },
          { arrow: '↗', place: 'ROHTAK · HISAR', km: '48 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.62, label: 'Bahadurgarh NH-9 / UER-II SPUI', angleDeg: 90, width: 18, clearanceY: 9.2, interchangeStyle: 'spui' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 440, label: 'NH-9 Straight toward Rohtak / Hisar' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'nh9_to_kmp',
        direction: 'straight',
        label: 'NH-9 → KMP Expressway',
        recommended: true,
      },
    ],
  },
  {
    id: 'nh9_to_kmp',
    name: 'NH 9 → KMP Expressway',
    region: 'Bahadurgarh – Asaudha – Kundli Axis, HR',
    roadClass: 'expressway',
    realKm: 34.0,
    speedLimitKmh: 120,
    simSpeedScale: 1.35,
    streetLightStyle: 'kmp_swept_y',
    width: 28,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.698, 76.912],
    gpsEnd: [28.765, 76.785],
    elevStartM: 232,
    elevEndM: 235,
    points: [
      [-920, 9.6, -4200],
      [-1150, 9.6, -4480],
      [-1360, 9.6, -4820],
      [-1460, 9.6, -5260],
      [-1400, 9.6, -5740],
    ],
    features: [
      { id: 'kmp_toll', kind: 'toll', name: 'KMP Western Peripheral Toll', t: 0.45 },
      { id: 'kmp_bounce', kind: 'bounce', name: 'KMP Cloverleaf Bridge Crest', t: 0.74, spanMeters: 100 },
    ],
    signs: [
      {
        t: 0.28,
        shield: 'KMP',
        title: 'KMP Expressway',
        subtitle: 'Western Peripheral · Swept Double-Y White LED · 120 km/h',
        destinations: [
          { arrow: '↑', place: 'ZIRAKPUR (230 km) · CHANDIGARH', km: '242 km' },
          { arrow: '→', place: 'KUNDLI / GT ROAD NH-44', km: '24 km' },
        ],
      },
      {
        t: 0.86,
        shield: 'NE-5 / 152D',
        title: 'Major Corridor Split',
        subtitle: 'Steer Left (NE-5) · Straight (152D) · Right (GT Rd)',
        destinations: [
          { arrow: '←', place: 'DELHI–KATRA NE-5 (125 km/h)', km: 'WEST' },
          { arrow: '↑', place: 'ZIRAKPUR · CHANDIGARH (152D)', km: '230 km' },
          { arrow: '→', place: 'GT ROAD NH-44 (85 km/h)', km: '156 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.30, label: 'Asaudha NH-9 Parclo Interchange', angleDeg: 90, width: 20, clearanceY: 8.8, interchangeStyle: 'parclo' },
      { t: 0.82, label: 'KMP–NE5 C-D Cloverleaf Interchange', angleDeg: -82, width: 20, clearanceY: 8.8, interchangeStyle: 'cd_cloverleaf', skipLoopQuadrants: [0] },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 560, label: 'KMP Straight Northeast toward Kundli / Sonipat' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'delhi_katra_trans_haryana',
        direction: 'straight',
        label: 'Trans-Haryana / NE-5 Core (125 km/h)',
        recommended: true,
      },
      {
        targetSegmentId: 'delhi_katra_spur',
        direction: 'left',
        label: 'Delhi–Katra Expy (NE-5 West Loop)',
        recommended: false,
      },
      {
        targetSegmentId: 'gt_road_north',
        direction: 'right',
        label: 'GT Road NH-44 (Max 85 km/h)',
        recommended: false,
      },
      {
        targetSegmentId: 'kmp_ne5_cloverleaf_loop',
        direction: 'right',
        label: 'KMP 270° Cloverleaf Loop Ramp',
        recommended: false,
      },
    ],
  },
  {
    id: 'kmp_ne5_cloverleaf_loop',
    name: 'KMP – NE-5 Banked Cloverleaf Loop',
    region: 'Asaudha / Kundli Interchange, Haryana',
    roadClass: 'connector',
    realKm: 2.4,
    speedLimitKmh: 65,
    simSpeedScale: 0.85,
    streetLightStyle: 'kmp_swept_y',
    surfaceVariant: 'loop_ramp',
    bankAngle: 0.17,
    width: 11,
    hasMedian: false,
    elevated: true,
    gpsStart: [28.765, 76.785],
    gpsEnd: [28.772, 76.789],
    elevStartM: 235,
    elevEndM: 235,
    points: [
      [-1400, 9.6, -5740],
      [-1325, 11.4, -5655],
      [-1260, 14.2, -5735],
      [-1310, 15.8, -5845],
      [-1415, 14.2, -5875],
      [-1465, 11.6, -5790],
      [-1400, 9.6, -5740],
    ],
    features: [],
    signs: [
      {
        t: 0.25,
        shield: 'KMP LOOP',
        title: 'KMP–NE5 270° Banked Cloverleaf',
        subtitle: 'Superelevated Curve Ramp · Merge Trans-Haryana / GT Rd',
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'delhi_katra_trans_haryana',
        direction: 'straight',
        label: 'Merge Trans-Haryana NE-5 North',
        recommended: true,
      },
      {
        targetSegmentId: 'kmp_gt_cloverleaf_slip',
        direction: 'right',
        label: 'Exit Slip → GT Road NH-44',
        recommended: false,
      },
    ],
  },
  {
    id: 'kmp_gt_cloverleaf_slip',
    name: 'KMP → GT Road Cloverleaf Slip Ramp',
    region: 'KMP / NH-44 Outer Collector Ramp, Haryana',
    roadClass: 'connector',
    realKm: 1.9,
    speedLimitKmh: 75,
    simSpeedScale: 0.85,
    streetLightStyle: 'nh152d_slim',
    surfaceVariant: 'exit_slip',
    bankAngle: 0.11,
    width: 11,
    hasMedian: false,
    elevated: true,
    gpsStart: [28.765, 76.785],
    gpsEnd: [28.785, 76.805],
    elevStartM: 235,
    elevEndM: 236,
    points: [
      [-1400, 9.6, -5740],
      [-1305, 11.4, -5840],
      [-1190, 13.8, -5980],
      [-1050, 12.2, -6220],
      [-890, 10.6, -6480],
      [-760, 9.8, -6700],
    ],
    features: [],
    signs: [
      {
        t: 0.36,
        shield: 'EXIT SLIP',
        title: 'GT Road Collector Slip Ramp',
        subtitle: 'Sweeping Merge onto NH-44 Murthal',
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'gt_road_north',
        direction: 'straight',
        label: 'Merge GT Road NH-44 North',
        recommended: true,
      },
    ],
  },
  {
    id: 'delhi_katra_spur',
    name: 'Delhi–Amritsar–Katra Expy (NE-5)',
    region: 'Sampla – Gohana – Jind – Katra Axis, HR',
    roadClass: 'expressway',
    realKm: 92.0,
    speedLimitKmh: 125,
    simSpeedScale: 2.05,
    streetLightStyle: 'ne5_angular_t',
    width: 28,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.765, 76.785],
    gpsEnd: [29.52, 76.59],
    elevStartM: 235,
    elevEndM: 248,
    points: [
      [-1400, 9.6, -5740],
      [-1780, 9.7, -6400],
      [-2080, 9.8, -7250],
      [-2040, 9.9, -8300],
      [-1720, 10.0, -9150],
      [-1360, 10.2, -9620],
    ],
    features: [
      { id: 'ne5_bounce', kind: 'bounce', name: 'NE-5 Greenfield Bridge Wave', t: 0.35, spanMeters: 110 },
      { id: 'ne5_toll', kind: 'toll', name: 'Delhi–Katra NE-5 Zero-Point Toll', t: 0.56 },
      { id: 'ne5_rest', kind: 'rest_stop', name: 'NE-5 Jind Haryana Plaza', t: 0.78 },
    ],
    signs: [
      {
        t: 0.25,
        shield: 'NE-5',
        title: 'Delhi–Katra Expressway',
        subtitle: '8-Lane Bharatmala Greenfield · 125 km/h',
        destinations: [
          { arrow: '↑', place: 'LUDHIANA · AMRITSAR · KATRA', km: '490 km' },
          { arrow: '↗', place: 'NH-152D · SAHA · CHANDIGARH', km: '132 km' },
        ],
      },
      {
        t: 0.88,
        shield: 'NH-152D',
        title: 'Merge Trans-Haryana 152D',
        subtitle: 'Northbound towards Ismailabad & Saha',
        destinations: [
          { arrow: '↑', place: 'ISMAILABAD · SAHA · CHANDIGARH', km: '128 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.42, label: 'Gohana–Jind NE-5 Parclo Interchange', angleDeg: 88, width: 20, clearanceY: 9.4, interchangeStyle: 'parclo' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 520, label: 'NE-5 Straight Northwest toward Ludhiana / Katra' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'trans_haryana_north',
        direction: 'straight',
        label: 'Trans-Haryana North → Saha & CHD',
        recommended: true,
      },
    ],
  },
  {
    id: 'gt_road_north',
    name: 'GT Road (NH-44)',
    region: 'Murthal – Panipat – Karnal – Kurukshetra – Ambala',
    roadClass: 'gt_road',
    realKm: 216.0,
    speedLimitKmh: 85,
    simSpeedScale: 2.6,
    streetLightStyle: 'gt_amber_sodium',
    width: 22,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.765, 76.785],
    gpsEnd: [30.565, 76.842],
    elevStartM: 235,
    elevEndM: 295,
    points: [
      [-1400, 9.6, -5740],
      [-760, 9.8, -6700],
      [-260, 10.2, -8000],
      [-210, 10.6, -9800],
      [-260, 11.0, -11600],
      [-380, 11.4, -13300],
      [-520, 11.8, -14700],
      [-640, 12.2, -15800],
    ],
    features: [
      { id: 'gt_dhaba_murthal', kind: 'dhaba', name: 'Murthal Amrik Sukhdev Halt', t: 0.22 },
      { id: 'gt_breaker_1', kind: 'speed_breaker', name: 'Panipat Town Breaker', t: 0.38 },
      { id: 'gt_toll_karnal', kind: 'toll', name: 'Karnal Bastara Toll Plaza', t: 0.56 },
      { id: 'gt_breaker_2', kind: 'speed_breaker', name: 'Kurukshetra Pipli Strip', t: 0.72 },
      { id: 'gt_breaker_3', kind: 'speed_breaker', name: 'Ambala Cantt Slowdown', t: 0.88 },
    ],
    signs: [
      {
        t: 0.18,
        shield: 'NH-44',
        title: 'Grand Trunk Road (GT Rd)',
        subtitle: 'Classic National Highway · Max 85 km/h',
        destinations: [
          { arrow: '↑', place: 'MURTHAL · PANIPAT · KARNAL', km: '82 km' },
          { arrow: '↑', place: 'AMBALA · ZIRAKPUR · AMRITSAR', km: '158 km' },
        ],
      },
      {
        t: 0.90,
        shield: 'AMBALA / NH-44',
        title: 'Zirakpur / Chandigarh / Amritsar Split',
        subtitle: 'Left: Sector 17 · Straight: Zirakpur · Right: Ludhiana–Amritsar',
        destinations: [
          { arrow: '←', place: 'SECTOR 17 CHANDIGARH (TRIBUNE)', km: '14 km' },
          { arrow: '↑', place: 'ZIRAKPUR · NH-5 KASAULI', km: '16 km' },
          { arrow: '→', place: 'LUDHIANA · JALANDHAR · AMRITSAR', km: '214 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.42, label: 'Panipat Elevated Cloverleaf', angleDeg: 85, width: 18, clearanceY: 9.2, interchangeStyle: 'cloverleaf' },
      { t: 0.78, label: 'Kurukshetra Pipli Trumpet Interchange', angleDeg: 90, width: 18, clearanceY: 9.2, interchangeStyle: 'trumpet' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 460, label: 'NH-44 Grand Trunk Corridor' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'zirakpur_chd_border',
        direction: 'straight',
        label: 'Zirakpur → Himalayan Expy',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_dakshin_marg',
        direction: 'left',
        label: 'Chandigarh Dakshin Marg → Sector 17',
        recommended: false,
      },
      {
        targetSegmentId: 'amritsar_nh44',
        direction: 'right',
        label: 'NH-44 West → Ludhiana & Amritsar',
        recommended: false,
      },
    ],
  },
  {
    id: 'amritsar_nh44',
    name: 'GT Road Punjab (NH-44) → Amritsar',
    region: 'Rajpura – Ludhiana – Jalandhar – Amritsar Plains, PB',
    roadClass: 'gt_road',
    realKm: 214.0,
    speedLimitKmh: 100,
    simSpeedScale: 2.8,
    streetLightStyle: 'gt_amber_sodium',
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.565, 76.842],
    gpsEnd: [31.634, 74.8723],
    elevStartM: 295,
    elevEndM: 234,
    points: [
      [-640, 12.2, -15800],
      [-1140, 12.2, -16220],
      [-1720, 12.2, -17050],
      [-2320, 12.2, -18180],
      [-2840, 12.2, -19350],
      [-3280, 12.2, -20420],
    ],
    features: [
      { id: 'asr_rajpura_toll', kind: 'toll', name: 'Rajpura–Sirhind GT FASTag Plaza', t: 0.18 },
      { id: 'asr_ludhiana_dhaba', kind: 'dhaba', name: 'Haveli Rangla Punjab · Jalandhar–Ludhiana', t: 0.52 },
      { id: 'asr_golden_gate', kind: 'landmark', name: 'Amritsar Heritage Gate & Golden Temple Approach', t: 0.96 },
    ],
    signs: [
      {
        t: 0.16,
        shield: 'NH-44 PB',
        title: 'Punjab GT Road · Amritsar Plains',
        subtitle: 'Flat Monotonic Doaba Highway · 100 km/h',
        destinations: [
          { arrow: '↑', place: 'LUDHIANA · PHAGWARA · JALANDHAR', km: '132 km' },
          { arrow: '↑', place: 'AMRITSAR · GOLDEN TEMPLE', km: '214 km' },
        ],
      },
      {
        t: 0.86,
        shield: 'AMRITSAR',
        title: 'Welcome to Amritsar (234 m ASL)',
        subtitle: 'Sri Harmandir Sahib Heritage Corridor Ahead',
      },
    ],
    nextOptions: [],
  },
  {
    id: 'delhi_katra_trans_haryana',
    name: 'Delhi–Katra / NH-152D South',
    region: 'Jhajjar – Rohtak – Jind – Kaithal, HR',
    roadClass: 'expressway',
    realKm: 75.0,
    speedLimitKmh: 125,
    simSpeedScale: 2.2,
    streetLightStyle: 'ne5_angular_t',
    width: 28,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.765, 76.785],
    gpsEnd: [29.52, 76.59],
    elevStartM: 235,
    elevEndM: 248,
    points: [
      [-1400, 9.6, -5740],
      [-1390, 9.8, -6700],
      [-1380, 10.0, -7700],
      [-1370, 10.1, -8700],
      [-1360, 10.2, -9620],
    ],
    features: [
      { id: 'th_s_bounce_1', kind: 'bounce', name: 'NH-152D Canal Bridge Wave', t: 0.30, spanMeters: 110 },
      { id: 'th_s_breaker', kind: 'speed_breaker', name: 'Kaithal Toll Approach Rumble', t: 0.54 },
      { id: 'th_s_toll', kind: 'toll', name: 'Trans-Haryana Kaithal Toll', t: 0.58 },
      { id: 'th_midpoint_rest', kind: 'rest_stop', name: 'Trans-Haryana Midpoint Plaza', t: 0.94 },
    ],
    signs: [
      {
        t: 0.25,
        shield: 'NE-5 / 152D',
        title: 'Trans-Haryana Greenfield',
        subtitle: '6-Lane Controlled Access · 125 km/h',
        destinations: [
          { arrow: '↑', place: 'KAITHAL · ISMAILABAD', km: '112 km' },
          { arrow: '↑', place: 'SAHA · CHANDIGARH · KASAULI', km: '215 km' },
        ],
      },
      {
        t: 0.88,
        shield: 'MIDPOINT',
        title: 'Trans-Haryana Midpoint',
        subtitle: 'Wayside Plaza · Fuel · EV Fast Charge',
        destinations: [
          { arrow: '↑', place: 'ISMAILABAD (NH-152D END)', km: '86 km' },
          { arrow: '↑', place: 'CHANDIGARH VIA SAHA NH-152', km: '128 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.38, label: 'Rohtak–Jind NH-352 Diamond Interchange', angleDeg: 88, width: 20, clearanceY: 9.4, interchangeStyle: 'diamond' },
      { t: 0.74, label: 'Kaithal–Narwana NH-65 Parclo', angleDeg: -85, width: 20, clearanceY: 9.4, interchangeStyle: 'parclo' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'trans_haryana_north',
        direction: 'straight',
        label: 'Trans-Haryana North → Ismailabad',
        recommended: true,
      },
    ],
  },
  {
    id: 'trans_haryana_north',
    name: 'Trans-Haryana Expy (NH-152D North)',
    region: 'Kaithal – Pehowa – Kurukshetra – Ismailabad',
    roadClass: 'expressway',
    realKm: 105.0,
    speedLimitKmh: 125,
    simSpeedScale: 2.3,
    streetLightStyle: 'nh152d_slim',
    width: 28,
    hasMedian: true,
    elevated: false,
    gpsStart: [29.52, 76.59],
    gpsEnd: [30.115, 76.82],
    elevStartM: 248,
    elevEndM: 268,
    points: [
      [-1360, 10.2, -9620],
      [-1300, 10.5, -10500],
      [-1210, 10.8, -11400],
      [-1100, 11.1, -12300],
      [-990, 11.3, -13120],
      [-900, 11.5, -13820],
    ],
    features: [
      { id: 'th_n_bounce_1', kind: 'bounce', name: 'Markanda River Viaduct Wave', t: 0.25, spanMeters: 115 },
      { id: 'th_n_rest', kind: 'rest_stop', name: 'Pehowa Expressway Lounge', t: 0.48 },
      { id: 'th_n_breaker', kind: 'speed_breaker', name: 'Ismailabad Toll Rumble', t: 0.65 },
      { id: 'th_n_toll', kind: 'toll', name: 'Ismailabad NH-152D Terminal Toll', t: 0.68 },
      { id: 'th_n_bounce_2', kind: 'bounce', name: 'NH-152 Trumpet Merge Crest', t: 0.88, spanMeters: 95 },
    ],
    signs: [
      {
        t: 0.40,
        shield: 'NH-152D',
        title: 'Trans-Haryana Expressway',
        subtitle: 'Ismailabad Terminal Ahead · 125 km/h',
        destinations: [
          { arrow: '↑', place: 'ISMAILABAD · SAHA NH-152', km: '42 km' },
          { arrow: '↑', place: 'CHANDIGARH · SHIMLA NH-5', km: '98 km' },
        ],
      },
      {
        t: 0.90,
        shield: 'NH-152',
        title: 'Saha Road & Ambala Split',
        subtitle: 'Proceed onto Saha NH-152 / NH-344 Corridor',
        destinations: [
          { arrow: '↑', place: 'SAHA · SHAHZADPUR · PANCHKULA', km: '42 km' },
          { arrow: '←', place: 'AMBALA · DERA BASSI · ZIRAKPUR', km: '44 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.56, label: 'Kurukshetra–Pehowa Trumpet', angleDeg: 92, width: 20, clearanceY: 9.4, interchangeStyle: 'trumpet' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 460, label: 'Ambala–Hisar NH-152 Straight Corridor' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'nh152_saha_road',
        direction: 'straight',
        label: 'Saha Road (NH-152 / NH-344)',
        recommended: true,
      },
    ],
  },
  {
    id: 'nh152_saha_road',
    name: 'Saha Road (NH-152 / NH-344)',
    region: 'Ismailabad – Ambala – Saha – Dera Bassi',
    roadClass: 'expressway',
    realKm: 50.0,
    speedLimitKmh: 110,
    simSpeedScale: 1.5,
    streetLightStyle: 'nh152d_slim',
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.115, 76.82],
    gpsEnd: [30.565, 76.842],
    elevStartM: 268,
    elevEndM: 295,
    points: [
      [-900, 11.5, -13820],
      [-840, 11.7, -14340],
      [-775, 11.9, -14840],
      [-710, 12.1, -15340],
      [-640, 12.2, -15800],
    ],
    features: [
      { id: 'saha_chowk', kind: 'landmark', name: 'Saha Growth Center Chowk', t: 0.42 },
      { id: 'saha_breaker', kind: 'speed_breaker', name: 'Saha Industrial Crossing Strip', t: 0.44 },
      { id: 'saha_bounce', kind: 'bounce', name: 'Ghaggar River Flyover Wave', t: 0.76, spanMeters: 95 },
    ],
    signs: [
      {
        t: 0.25,
        shield: 'NH-152',
        title: 'Saha – Ambala – Panchkula Rd',
        subtitle: '4-Lane Divided Highway · 110 km/h',
        destinations: [
          { arrow: '↑', place: 'ZIRAKPUR · CHANDIGARH BORDER', km: '32 km' },
          { arrow: '↗', place: 'SAHA IND. PARK · YAMUNANAGAR', km: '7 km' },
        ],
      },
      {
        t: 0.88,
        shield: 'CHD GATEWAY',
        title: 'Chandigarh & Zirakpur Approach',
        subtitle: 'Smooth Entry to Sector 17 or NH-5 Bypass',
        destinations: [
          { arrow: '←', place: 'SECTOR 17 CHANDIGARH (DAKSHIN MARG)', km: '12 km' },
          { arrow: '↑', place: 'ZIRAKPUR · PANCHKULA · KASAULI', km: '16 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.48, label: 'Saha NH-344 Diamond Overpass', angleDeg: 86, width: 18, clearanceY: 8.6, interchangeStyle: 'diamond' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 480, label: 'Panchkula / Ramgarh Ring Continuation' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'zirakpur_chd_border',
        direction: 'straight',
        label: 'Zirakpur Bypass → Pinjore & NH-5',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_dakshin_marg',
        direction: 'left',
        label: 'Chandigarh Entry → Dakshin Marg & Sec 17',
        recommended: false,
      },
      {
        targetSegmentId: 'saha_chd_cloverleaf_loop',
        direction: 'right',
        label: 'Cloverleaf Banked Loop → Zirakpur / CHD',
        recommended: false,
      },
    ],
  },
  {
    id: 'saha_chd_cloverleaf_loop',
    name: 'Saha – Zirakpur Banked Cloverleaf Loop',
    region: 'Dera Bassi / Zirakpur Interchange, PB',
    roadClass: 'connector',
    realKm: 2.1,
    speedLimitKmh: 65,
    simSpeedScale: 0.72,
    streetLightStyle: 'ne5_angular_t',
    surfaceVariant: 'loop_ramp',
    bankAngle: 0.16,
    width: 11,
    hasMedian: false,
    elevated: true,
    gpsStart: [30.565, 76.842],
    gpsEnd: [30.575, 76.844],
    elevStartM: 295,
    elevEndM: 297,
    points: [
      [-640, 12.2, -15800],
      [-555, 14.0, -15740],
      [-505, 16.5, -15825],
      [-555, 17.8, -15925],
      [-655, 16.2, -15935],
      [-700, 13.8, -15855],
      [-640, 12.2, -15800],
    ],
    features: [],
    signs: [
      {
        t: 0.30,
        shield: 'CLOVERLEAF',
        title: 'Zirakpur / CHD Banked Loop',
        subtitle: '270° Cloverleaf Overpass → Chandigarh, Amritsar or NH-5',
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'zirakpur_chd_border',
        direction: 'straight',
        label: 'Zirakpur Bypass → NH-5 Kasauli',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_dakshin_marg',
        direction: 'left',
        label: 'Chandigarh Dakshin Marg → Sector 17',
        recommended: false,
      },
      {
        targetSegmentId: 'amritsar_nh44',
        direction: 'right',
        label: 'NH-44 Punjab → Ludhiana & Amritsar',
        recommended: false,
      },
    ],
  },
  {
    id: 'chandigarh_dakshin_marg',
    name: 'Dakshin Marg · Sarovar Path · Sec 20A / 21D',
    region: 'Chandigarh (The City Beautiful)',
    roadClass: 'urban',
    realKm: 12.0,
    speedLimitKmh: 65,
    simSpeedScale: 0.9,
    streetLightStyle: 'chd_dakshin_mast',
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.692, 76.818],
    gpsEnd: [30.728, 76.767],
    elevStartM: 318,
    elevEndM: 334,
    // Tangent-matched from [-640, 12.2, -15800] -> curves West into Tribune Chowk -> Sec 35B/22C JW Marriott Chowk [-880, 10.6, -16300]
    points: [
      [-640, 12.2, -15800],
      [-655, 11.7, -16000],
      [-720, 11.2, -16180],
      [-810, 10.8, -16260],
      [-880, 10.6, -16300],
    ],
    features: [
      { id: 'chd_tribune_breaker', kind: 'speed_breaker', name: 'Tribune Chowk Strip', t: 0.34 },
      { id: 'chd_sec35_table', kind: 'speed_breaker', name: 'Sector 35B / 22C Brick Table', t: 0.78 },
    ],
    roundabouts: [
      { t: 0.34, radius: 22, name: 'Tribune Chowk' },
      { t: 0.86, radius: 21, name: 'Kisan Bhawan Chowk (Sec 35B / 22C)' },
    ],
    signs: [
      {
        t: 0.16,
        shield: 'CHANDIGARH',
        title: 'Dakshin Marg · City Beautiful',
        subtitle: 'Hallomajra → Tribune Chowk → Sector 35/22',
        destinations: [
          { arrow: '↑', place: 'HIMALAYA MARG · SECTOR 17 PIAZZA', km: '9 km' },
          { arrow: '↗', place: 'MADHYA MARG · PANCHKULA NH-5', km: '12 km' },
        ],
      },
    ],
    flyoverCrossings: [],
    nextOptions: [
      {
        targetSegmentId: 'chandigarh_himalaya_marg',
        direction: 'straight',
        label: 'Himalaya Marg → Sector 17 Plaza',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_madhya_marg',
        direction: 'right',
        label: 'Madhya Marg → Transport Chowk & NH-5',
        recommended: false,
      },
    ],
  },
  {
    id: 'chandigarh_himalaya_marg',
    name: 'Himalaya Marg · Sector 22C → Aroma Chowk',
    region: 'Sector 22 / 21 / 17, Chandigarh',
    roadClass: 'urban',
    realKm: 7.5,
    speedLimitKmh: 60,
    simSpeedScale: 0.9,
    streetLightStyle: 'chd_gooseneck',
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.728, 76.767],
    gpsEnd: [30.741, 76.779],
    elevStartM: 334,
    elevEndM: 342,
    points: [
      [-880, 10.6, -16300],
      [-955, 11.4, -16480],
      [-970, 12.2, -16700],
      [-880, 13.0, -16880],
    ],
    features: [
      { id: 'chd_him_table', kind: 'speed_breaker', name: 'Aroma Chowk Raised Crossing', t: 0.54 },
    ],
    roundabouts: [
      { t: 0.54, radius: 22, name: 'Aroma Chowk (Sector 22 / 21)' },
    ],
    signs: [
      {
        t: 0.30,
        shield: 'HIMALAYA MARG',
        title: 'Sector 22C · Matka Chowk Ahead',
        subtitle: 'Tree-Lined Amaltas Avenue · Brick Cycle Track',
        destinations: [
          { arrow: '↑', place: 'JAN MARG · SECTOR 17 PIAZZA', km: '3 km' },
          { arrow: '↗', place: 'CAPITOL COMPLEX / OPEN HAND', km: '5 km' },
        ],
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'chandigarh_jan_marg',
        direction: 'straight',
        label: 'Jan Marg → Sector 17 Piazza & Open Hand',
        recommended: true,
      },
    ],
  },
  {
    id: 'chandigarh_jan_marg',
    name: 'Jan Marg · Sector 17 & Capitol Complex',
    region: 'Sector 17 Piazza / Sukhna, Chandigarh',
    roadClass: 'urban',
    realKm: 6.5,
    speedLimitKmh: 55,
    simSpeedScale: 0.9,
    streetLightStyle: 'chd_gooseneck',
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.741, 76.779],
    gpsEnd: [30.718, 76.835],
    elevStartM: 342,
    elevEndM: 350,
    points: [
      [-880, 13.0, -16880],
      [-760, 13.5, -16900],
      [-640, 14.0, -16720],
      [-550, 14.5, -16590],
      [-460, 15.0, -16840],
    ],
    features: [
      { id: 'chd_s17', kind: 'landmark', name: 'Sector 17 Piazza · Open Hand · Secretariat', t: 0.34 },
      { id: 'chd_sukhna_table', kind: 'speed_breaker', name: 'Capitol Housing Board Table', t: 0.78 },
    ],
    roundabouts: [
      { t: 0.16, radius: 22, name: 'Matka Chowk (Sector 17 / 16)' },
      { t: 0.72, radius: 20, name: 'Press / Sukhna Lake Chowk' },
    ],
    signs: [
      {
        t: 0.22,
        shield: 'SEC-17',
        title: 'Sector 17 Piazza · Open Hand',
        subtitle: 'Le Corbusier Concrete & Amaltas Boulevards',
        destinations: [
          { arrow: '↑', place: 'SUKHNA LAKE · HOUSING BOARD', km: '4 km' },
          { arrow: '↗', place: 'PINJORE GARDENS · NH-5 KASAULI', km: '42 km' },
        ],
      },
      {
        t: 0.86,
        shield: 'NH-5',
        title: 'Chandigarh Exit → Pinjore / NH-5',
        subtitle: 'Pinjore Foothills to Kasauli Pine Ascent',
        destinations: [
          { arrow: '↑', place: 'PINJORE · PARWANOO · KASAULI', km: '42 km' },
        ],
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'pinjore_nh5',
        direction: 'straight',
        label: 'NH-5 Pinjore Gardens → Parwanoo',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_sukhna_path',
        direction: 'left',
        label: 'Sukhna Path → Sector 26 / 17',
        recommended: false,
      },
    ],
  },
  {
    id: 'chandigarh_sarovar_path',
    name: 'Sarovar Path · Sec 35B / 21D / 20A',
    region: 'Sector 35B – 21D – 20A Grid, Chandigarh',
    roadClass: 'urban',
    realKm: 5.5,
    speedLimitKmh: 55,
    simSpeedScale: 0.9,
    streetLightStyle: 'chd_gooseneck',
    width: 20,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.721, 76.758],
    gpsEnd: [30.726, 76.798],
    elevStartM: 331,
    elevEndM: 338,
    points: [
      [-1120, 10.2, -16220],
      [-940, 10.5, -16260],
      [-760, 11.8, -16220],
      [-520, 10.2, -16220],
    ],
    features: [
      { id: 'chd_sarovar_table', kind: 'speed_breaker', name: 'Sector 21D / 20A Speed Table', t: 0.52 },
    ],
    roundabouts: [
      { t: 0.60, radius: 19, name: 'Sarovar Path – Sukhna Chowk (Sec 21D/20A)' },
    ],
    signs: [
      {
        t: 0.25,
        shield: 'SAROVAR PATH',
        title: 'Sarovar Path · Sector 21D / 20A',
        subtitle: 'Tree-Lined Grid Avenue · Brick Cycle Tracks',
        destinations: [
          { arrow: '↑', place: 'SECTOR 20A / TRIBUNE / SUKHNA PATH', km: '2 km' },
          { arrow: '←', place: 'SECTOR 17 PIAZZA VIA SUKHNA PATH', km: '3 km' },
        ],
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'chandigarh_madhya_marg',
        direction: 'straight',
        label: 'Madhya Marg → Transport Chowk & NH-5',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_sukhna_path',
        direction: 'left',
        label: 'Sukhna Path North → Sector 17 / 26',
        recommended: false,
      },
    ],
  },
  {
    id: 'chandigarh_udyog_path',
    name: 'Udyog Path · Sector 22C / 17 Grid',
    region: 'Sector 22C – 17 – 26, Chandigarh',
    roadClass: 'urban',
    realKm: 5.0,
    speedLimitKmh: 55,
    simSpeedScale: 0.9,
    streetLightStyle: 'chd_gooseneck',
    width: 20,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.732, 76.762],
    gpsEnd: [30.736, 76.801],
    elevStartM: 336,
    elevEndM: 343,
    points: [
      [-1120, 12.1, -16500],
      [-955, 11.4, -16480],
      [-760, 12.8, -16500],
      [-520, 12.1, -16500],
    ],
    features: [
      { id: 'chd_udyog_table', kind: 'speed_breaker', name: 'Udyog Path Sector 22 Table', t: 0.48 },
    ],
    roundabouts: [
      { t: 0.60, radius: 19, name: 'Sector 17 / 22 Udyog Chowk' },
    ],
    signs: [
      {
        t: 0.30,
        shield: 'UDYOG PATH',
        title: 'Udyog Path · Sector 22C / 17',
        subtitle: 'Sector Market Verandas · Red-Brick Walls',
        destinations: [
          { arrow: '↑', place: 'MADHYA MARG / SECTOR 26', km: '2 km' },
          { arrow: '←', place: 'JAN MARG / SECTOR 17 PIAZZA', km: '2 km' },
        ],
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'chandigarh_madhya_marg',
        direction: 'straight',
        label: 'Madhya Marg → Pinjore NH-5',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_jan_marg',
        direction: 'left',
        label: 'Jan Marg → Sector 17 Piazza',
        recommended: false,
      },
    ],
  },
  {
    id: 'chandigarh_sukhna_path',
    name: 'Sukhna Path · Sector 34 / 17 / 26 Corridor',
    region: 'Sector 34 – 22 – 17 – 26, Chandigarh',
    roadClass: 'urban',
    realKm: 6.0,
    speedLimitKmh: 60,
    simSpeedScale: 0.9,
    streetLightStyle: 'chd_dakshin_mast',
    width: 22,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.718, 76.782],
    gpsEnd: [30.748, 76.798],
    elevStartM: 332,
    elevEndM: 348,
    points: [
      [-760, 10.5, -15940],
      [-760, 11.8, -16220],
      [-760, 12.8, -16500],
      [-760, 14.2, -17000],
    ],
    features: [
      { id: 'chd_sukhna_table_1', kind: 'speed_breaker', name: 'Sector 17 / 26 Grid Raised Crossing', t: 0.56 },
    ],
    roundabouts: [
      { t: 0.52, radius: 20, name: 'Sukhna – Udyog Sector 17 Chowk' },
    ],
    signs: [
      {
        t: 0.28,
        shield: 'SUKHNA PATH',
        title: 'Sukhna Path · Sector Grid Spine',
        subtitle: 'Amaltas Canopy Tunnel · Brick Cycle Track',
        destinations: [
          { arrow: '↑', place: 'JAN MARG / CAPITOL / NH-5', km: '4 km' },
        ],
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'pinjore_nh5',
        direction: 'straight',
        label: 'NH-5 Pinjore Gardens → Parwanoo',
        recommended: true,
      },
      {
        targetSegmentId: 'chandigarh_jan_marg',
        direction: 'left',
        label: 'Jan Marg → Sector 17 Plaza',
        recommended: false,
      },
    ],
  },
  {
    id: 'chandigarh_madhya_marg',
    name: 'Madhya Marg · Transport Chowk → NH-5',
    region: 'Sector 26 / Grain Market / Housing Board, CHD',
    roadClass: 'urban',
    realKm: 8.5,
    speedLimitKmh: 65,
    simSpeedScale: 0.9,
    streetLightStyle: 'chd_gooseneck',
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.728, 76.767],
    gpsEnd: [30.718, 76.835],
    elevStartM: 334,
    elevEndM: 350,
    points: [
      [-880, 10.6, -16300],
      [-740, 11.7, -16400],
      [-610, 13.0, -16540],
      [-515, 14.2, -16680],
      [-460, 15.0, -16840],
    ],
    features: [
      { id: 'chd_madhya_table', kind: 'speed_breaker', name: 'Transport Chowk Speed Table', t: 0.52 },
    ],
    roundabouts: [
      { t: 0.50, radius: 22, name: 'Transport Chowk (Sector 26)' },
    ],
    signs: [
      {
        t: 0.32,
        shield: 'MADHYA MARG',
        title: 'Madhya Marg Boulevard',
        subtitle: 'Grain Market · Housing Board · Panchkula',
        destinations: [
          { arrow: '↑', place: 'PANCHKULA · PINJORE NH-5', km: '10 km' },
          { arrow: '↑', place: 'TATA MYST KASAULI (NH-5)', km: '58 km' },
        ],
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'pinjore_nh5',
        direction: 'straight',
        label: 'NH-5 Pinjore Gardens → Parwanoo',
        recommended: true,
      },
    ],
  },
  {
    id: 'zirakpur_chd_border',
    name: 'Zirakpur – Panchkula PR-7 Bypass',
    region: 'Punjab / Chandigarh Border',
    roadClass: 'expressway',
    realKm: 14.0,
    speedLimitKmh: 100,
    simSpeedScale: 1.05,
    streetLightStyle: 'ne5_angular_t',
    width: 24,
    hasMedian: true,
    elevated: true,
    gpsStart: [30.565, 76.842],
    gpsEnd: [30.718, 76.835],
    elevStartM: 295,
    elevEndM: 350,
    points: [
      [-640, 12.2, -15800],
      [-515, 13.0, -16060],
      [-420, 14.0, -16440],
      [-460, 15.0, -16840],
    ],
    features: [
      { id: 'zrk_bounce', kind: 'bounce', name: 'Zirakpur Elevated Flyover Crest', t: 0.50, spanMeters: 85 },
    ],
    signs: [
      {
        t: 0.36,
        shield: 'ZIRAKPUR',
        title: 'Zirakpur · Panchkula Bypass',
        subtitle: 'Elevated Viaduct to Pinjore & Himalayan Expy',
        destinations: [
          { arrow: '↑', place: 'PINJORE · PARWANOO · KASAULI', km: '44 km' },
          { arrow: '←', place: 'CHANDIGARH SECTOR 17', km: '10 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.45, label: 'Zirakpur Elevated NH-7 / PR-7 Directional-T', angleDeg: 85, width: 20, clearanceY: 9.4, interchangeStyle: 'directional_t' },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 420, label: 'Kalka / Panchkula IT Park Link' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'pinjore_nh5',
        direction: 'straight',
        label: 'NH-5 Pinjore → Himalayan Expy',
        recommended: true,
      },
    ],
  },
  {
    id: 'pinjore_nh5',
    name: 'NH-5 Pinjore–Parwanoo Bypass',
    region: 'Panchkula – Pinjore – Kalka – Parwanoo, HR/HP',
    roadClass: 'expressway',
    realKm: 14.0,
    speedLimitKmh: 90,
    simSpeedScale: 1.2,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.06,
    width: 20,
    hasMedian: true,
    elevated: false,
    gpsStart: [30.718, 76.835],
    gpsEnd: [30.805, 76.912],
    elevStartM: 350,
    elevEndM: 585,
    points: [
      [-460, 15.0, -16840],
      [-395, 24.5, -17030],
      [-255, 32.0, -17220],
      [-345, 43.0, -17440],
      [-205, 52.0, -17630],
      [-120, 62.0, -17780],
    ],
    features: [
      { id: 'pinjore_gardens', kind: 'landmark', name: 'Pinjore Mughal Yadavindra Gardens & Shivalik Foothills', t: 0.48 },
      { id: 'pinjore_toll', kind: 'toll', name: 'Chandi Mandir – Pinjore Bypass Plaza', t: 0.34 },
      { id: 'pinjore_breaker', kind: 'speed_breaker', name: 'Pinjore Kalka Bypass Approach', t: 0.85 },
    ],
    signs: [
      {
        t: 0.32,
        shield: 'NH-5',
        title: 'Pinjore–Parwanoo Bypass · Continuous NH-5',
        subtitle: 'Exit 4 Ahead for NH-5 Parwanoo, Dharampur & Shimla',
        destinations: [
          { arrow: '↑', place: 'PARWANOO · DHARAMPUR · SHIMLA', km: '38 km' },
          { arrow: '↗', place: 'KASAULI HERITAGE RIDGE', km: '44 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.62, label: 'Pinjore – Parwanoo NH-105 Trumpet', angleDeg: 88, width: 16, clearanceY: 8.8, interchangeStyle: 'trumpet' },
    ],
    tunnels: [
      { id: 'kalka_foothill_tunnel', name: 'Pinjore–Kalka Foothill Twin Bore Tunnel', tStart: 0.72, tEnd: 0.79 },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 380, label: 'Kalka Old Town Bazaar Loop' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'himalayan_expy_dharampur',
        direction: 'straight',
        label: 'NH-5 Himalayan Expressway (Parwanoo → Kumarhatti)',
        recommended: true,
      },
      {
        targetSegmentId: 'pinjore_parwanoo_bypass_ramp',
        direction: 'right',
        label: 'Exit 4 Trumpet Flyover → NH-5 Parwanoo Bypass',
        recommended: false,
      },
    ],
  },
  {
    id: 'pinjore_parwanoo_bypass_ramp',
    name: 'Pinjore–Parwanoo Bypass Trumpet Flyover',
    region: 'Pinjore – Parwanoo NH-5 Grade-Separated Interchange',
    roadClass: 'connector',
    realKm: 2.2,
    speedLimitKmh: 70,
    simSpeedScale: 0.85,
    streetLightStyle: 'hill_bracket',
    surfaceVariant: 'exit_slip',
    bankAngle: 0.14,
    width: 11,
    hasMedian: false,
    elevated: true,
    gpsStart: [30.805, 76.912],
    gpsEnd: [30.809, 76.915],
    elevStartM: 585,
    elevEndM: 592,
    points: [
      [-120, 62.0, -17780],
      [-58, 67.5, -17810],
      [4, 73.8, -17865],
      [-24, 72.0, -17924],
      [-88, 66.2, -17845],
      [-120, 62.0, -17780],
    ],
    features: [],
    signs: [
      {
        t: 0.34,
        shield: 'EXIT 4 · NH-5',
        title: 'Pinjore–Parwanoo Bypass Ramp',
        subtitle: 'Elevated Banked Trumpet Flyover → Himachal Climb',
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'himalayan_expy_dharampur',
        direction: 'straight',
        label: 'Merge NH-5 Himalayan Expressway',
        recommended: true,
      },
    ],
  },
  {
    id: 'himalayan_expy_dharampur',
    name: 'Himalayan Expy (NH-5) · Parwanoo – Dharampur',
    region: 'Parwanoo – Timber Trail – Jabli – Dharampur, HP',
    roadClass: 'expressway',
    realKm: 13.0,
    speedLimitKmh: 82,
    simSpeedScale: 1.2,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.11,
    width: 17.5,
    hasMedian: true,
    elevated: false,
    hasHeritageRailway: true,
    gpsStart: [30.805, 76.912],
    gpsEnd: [30.8984, 77.0185],
    elevStartM: 585,
    elevEndM: 1180,
    points: [
      [-120, 62.0, -17780],
      [135, 84.0, -18060],
      [-85, 79.0, -18360],
      [245, 118.0, -18650],
    ],
    features: [
      { id: 'parwanoo_breaker', kind: 'speed_breaker', name: 'Himachal Border Slowdown', t: 0.16 },
      { id: 'parwanoo_toll', kind: 'toll', name: 'Parwanoo Sanwara Toll · Timber Trail', t: 0.22 },
      { id: 'giani_dhaba', kind: 'dhaba', name: 'Giani Da Dhaba · Dharampur', t: 0.94 },
    ],
    signs: [
      {
        t: 0.14,
        shield: 'NH-5 HP',
        title: 'Welcome to Himachal Pradesh · NH-5',
        subtitle: 'Steep +7.2% Mountain Climb · Timber Trail & Shivalik Gorge',
        destinations: [
          { arrow: '↑', place: 'DHARAMPUR · KUMARHATTI · SHIMLA', km: '24 km' },
          { arrow: '↙', place: 'KASAULI RIDGE VIA SANAWAR', km: '16 km' },
        ],
      },
      {
        t: 0.58,
        shield: 'DHARAMPUR',
        title: 'Dharampur · Giani Da Dhaba · +7.5% Grade',
        subtitle: 'Pine & Apple Ridge Highway · 1,180 m ASL',
        destinations: [
          { arrow: '↑', place: 'NH-5 BAROG · SOLAN · SHIMLA', km: '42 km' },
          { arrow: '←', place: 'KASAULI HERITAGE MALL RIDGE', km: '14 km' },
        ],
      },
      {
        t: 0.92,
        shield: 'DHARAMPUR FORK',
        title: 'Dharampur NH-5 Junction',
        subtitle: 'Straight for Solan / Shimla · Left for Sanawar / Garkhal / Kasauli Ridge',
        destinations: [
          { arrow: '↑', place: 'NH-5 SOLAN · SHIMLA · NARKANDA', km: '65 km' },
          { arrow: '←', place: 'KASAULI SUNSET RIDGE (1,820 m)', km: '14 km' },
        ],
      },
    ],
    flyoverCrossings: [
      { t: 0.48, label: 'Sanwara–Dharampur Roundabout Interchange', angleDeg: 88, width: 16, clearanceY: 8.8, interchangeStyle: 'roundabout_interchange' },
    ],
    tunnels: [
      { id: 'jabli_sanwara_tunnel', name: 'Jabli–Sanwara Ridge Tunnel & Toy Rail Overlook', tStart: 0.28, tEnd: 0.35, hasRailwayParallel: true },
    ],
    nextOptions: [
      {
        targetSegmentId: 'nh5_dharampur_kumarhatti',
        direction: 'straight',
        label: 'Straight: Continuous NH-5 (Solan · Shimla · Narkanda)',
        recommended: true,
      },
      {
        targetSegmentId: 'kasauli_old_mall',
        direction: 'left',
        label: 'Left: Kasauli Ridge Spur via Sanawar & Garkhal (14 km Hairpins)',
        recommended: false,
      },
    ],
  },
  {
    id: 'nh5_dharampur_kumarhatti',
    name: 'NH-5 · Dharampur – Kumarhatti',
    region: 'Dharampur – Barog Approach – Kumarhatti, HP',
    roadClass: 'hill_myst',
    realKm: 9.5,
    speedLimitKmh: 62,
    simSpeedScale: 1.2,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.11,
    width: 15.5,
    hasMedian: true,
    elevated: false,
    hasHeritageRailway: true,
    gpsStart: [30.8984, 77.0185],
    gpsEnd: [30.892, 76.994],
    elevStartM: 1180,
    elevEndM: 1320,
    points: [
      [245, 118.0, -18650],
      [425, 142.0, -18960],
      [215, 136.0, -19280],
      [460, 172.0, -19600],
    ],
    features: [
      { id: 'kumarhatti_breaker', kind: 'speed_breaker', name: 'Kumarhatti Junction Strip', t: 0.9 },
    ],
    signs: [
      {
        t: 0.18,
        shield: 'NH-5',
        title: 'Continuous NH-5 · Barog – Solan – Shimla',
        subtitle: 'Kasauli fork is behind you · Stay on NH-5 for the Shimla trunk',
      },
      {
        t: 0.84,
        shield: 'KUMARHATTI',
        title: 'Kumarhatti NH-5 Split',
        subtitle: 'Straight for Continuous NH-5 · Right for Nahan Rd / Tata Myst',
        destinations: [
          { arrow: '↑', place: 'NH-5 SOLAN · SHIMLA · NARKANDA', km: '65 km' },
          { arrow: '→', place: 'OPTIONAL: NAHAN RD / TATA MYST', km: '18 km' },
        ],
      },
    ],
    throughContinuations: [
      { end: 'end', lengthM: 420, label: 'NH-5 Barog Tunnel / Solan – Shimla' },
    ],
    nextOptions: [
      {
        targetSegmentId: 'nh5_narkanda',
        direction: 'straight',
        label: 'Straight: Continuous NH-5 (Solan · Shimla · Narkanda)',
        recommended: true,
      },
      {
        targetSegmentId: 'kumarhatti_nahan_joharji',
        direction: 'right',
        label: 'Right: Optional Nahan Rd → Joharji / Tata Myst',
        recommended: false,
      },
    ],
  },
  {
    id: 'kasauli_old_mall',
    name: 'Kasauli Ridge Spur (MDR-10) · Dharampur – Sanawar – Garkhal – Kasauli',
    region: 'Dharampur – Sanawar – Garkhal – Kasauli Mall & Sunset Point (1,820 m), HP',
    roadClass: 'hill_nahan',
    realKm: 14.0,
    speedLimitKmh: 48,
    simSpeedScale: 1.05,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.14,
    width: 10.5,
    hasMedian: false,
    elevated: false,
    gpsStart: [30.8984, 77.0185],
    gpsEnd: [30.8984, 76.9652],
    elevStartM: 1180,
    elevEndM: 1820,
    points: [
      [245, 118.0, -18650],
      [295, 194.0, -19780],
      [465, 218.0, -19980],
      [185, 242.0, -20160],
      [335, 266.0, -20380],
      [95, 284.0, -20580],
      [140, 298.0, -20760],
    ],
    features: [
      { id: 'kasauli_sanawar_orchard', kind: 'landmark', name: 'Sanawar Mist & Apple Terrace', t: 0.34 },
      { id: 'garkhal_bazaar', kind: 'landmark', name: 'Garkhal Bazaar & Kasauli Ridge Switchback', t: 0.62 },
      { id: 'kasauli_mall_view', kind: 'landmark', name: 'Kasauli Heritage Mall & Sunset Ridge (1,820 m)', t: 0.94 },
    ],
    signs: [
      {
        t: 0.16,
        shield: 'MDR-10',
        title: 'Kasauli Ridge Spur · Exiting NH-5',
        subtitle: 'Sanawar → Garkhal → Kasauli · +8.8% Gradient · Through traffic stays on NH-5',
      },
      {
        t: 0.58,
        shield: 'GARKHAL',
        title: 'Garkhal · Kasauli Ridge Switchbacks',
        subtitle: 'Mist & Pine Ridge Ahead · 1,560 m ASL',
      },
      {
        t: 0.86,
        shield: '1,820 m',
        title: 'Kasauli Sunset Point & Heritage Mall',
        subtitle: 'Deodar Mist Crest · Optional Side Link to Tata Myst',
      },
    ],
    nextOptions: [],
  },
  {
    id: 'kumarhatti_nahan_joharji',
    name: 'Nahan Road (Optional Spur · Kumarhatti → Joharji)',
    region: 'Solan – Nahan Pine Corridor, HP',
    roadClass: 'hill_nahan',
    realKm: 12.0,
    speedLimitKmh: 62,
    simSpeedScale: 1.25,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.12,
    width: 11.5,
    hasMedian: false,
    elevated: false,
    gpsStart: [30.892, 76.994],
    gpsEnd: [30.864, 77.026],
    elevStartM: 1320,
    elevEndM: 1460,
    points: [
      [460, 172.0, -19600],
      [710, 190.0, -19660],
      [860, 184.0, -19880],
      [630, 206.0, -20080],
      [320, 199.0, -20320],
      [420, 224.0, -20650],
    ],
    features: [
      { id: 'nahan_stream', kind: 'landmark', name: 'Pine Gorge Stream Crossing', t: 0.45 },
      { id: 'joharji_breaker', kind: 'speed_breaker', name: 'Joharji Temple Turn Strip', t: 0.92 },
    ],
    signs: [
      {
        t: 0.20,
        shield: 'NH-907A',
        title: 'Nahan Rd · Kumarhatti → Joharji',
        subtitle: '12 km Winding Pine Ascent · Optional Estate Spur',
      },
      {
        t: 0.86,
        shield: 'JOHARJI',
        title: 'Joharji Turn → RIGHT',
        subtitle: 'Tata Myst, Kasauli (6.5 km Switchbacks) ↗',
      },
    ],
    nextOptions: [
      {
        targetSegmentId: 'joharji_tata_myst',
        direction: 'right',
        label: 'Tata Myst, Kasauli — 6.5 km Switchbacks',
        recommended: true,
      },
    ],
  },
  {
    id: 'joharji_tata_myst',
    name: 'Joharji → Tata Myst Hill Road (Optional)',
    region: 'Tata Myst Estate, Kasauli (HP)',
    roadClass: 'hill_myst',
    realKm: 6.5,
    speedLimitKmh: 52,
    simSpeedScale: 1.25,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.14,
    width: 10.5,
    hasMedian: false,
    elevated: false,
    gpsStart: [30.864, 77.026],
    gpsEnd: [30.8443, 77.0444],
    elevStartM: 1460,
    elevEndM: 1560,
    points: [
      [420, 224.0, -20650],
      [620, 244.0, -20660],
      [760, 238.0, -20780],
      [580, 266.0, -20870],
      [310, 260.0, -20820],
      [220, 286.0, -20950],
      [350, 289.0, -21020],
      [460, 294.0, -20920],
    ],
    features: [
      { id: 'myst_stream_bridge', kind: 'landmark', name: 'Mountain Stream Stone Bridge', t: 0.42 },
      { id: 'myst_orchard_gate', kind: 'landmark', name: 'Tata Myst Topiary Driveway Gate', t: 0.82 },
      { id: 'tata_myst_arrival', kind: 'landmark', name: 'Tata Myst · Kasauli Luxury Villas', t: 0.98 },
    ],
    signs: [
      {
        t: 0.18,
        shield: 'HILLS',
        title: 'Switchback Ascent · 6.5 km',
        subtitle: 'Aerial < 2.2 km · Himalayan Chir Pine Gorge',
      },
      {
        t: 0.84,
        shield: 'TATA MYST',
        title: 'Welcome to Tata Myst',
        subtitle: 'Kasauli Luxury Hillside Sanctuary · Villas & Deck',
      },
    ],
    nextOptions: [],
  },
  {
    id: 'nh5_narkanda',
    name: 'NH-5 Constant: Solan – Shimla – Kufri – Theog – Narkanda',
    region: 'Barog – Solan – Shimla – Kufri – Theog – Narkanda Apple Orchards, HP',
    roadClass: 'hill_myst',
    realKm: 65.0,
    speedLimitKmh: 62,
    simSpeedScale: 1.45,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.11,
    width: 12.5,
    hasMedian: false,
    elevated: false,
    gpsStart: [30.892, 76.994],
    gpsEnd: [31.257, 77.46],
    elevStartM: 1320,
    elevEndM: 2700,
    points: [
      [460, 172.0, -19600],
      [710, 238.0, -20160],
      [490, 226.0, -20780],
      [860, 382.0, -21480],
      [680, 368.0, -22240],
      [1100, 525.0, -23000],
    ],
    features: [
      { id: 'solan_brewery_ridge', kind: 'landmark', name: 'Solan Brewery Ridge Townscape', t: 0.12 },
      { id: 'barog_tunnel_climb', kind: 'landmark', name: 'Barog & Solan NH-5 Orchard Slope', t: 0.28 },
      { id: 'shimla_ridge_jakhoo', kind: 'landmark', name: 'Shimla Ridge & Jakhoo Silhouette', t: 0.52 },
      { id: 'shimla_tunnel', kind: 'bounce', name: 'Dhalli – Kufri Pine Ridge Crest', t: 0.58, spanMeters: 90 },
      { id: 'narkanda_view', kind: 'landmark', name: 'Hatu Peak & Narkanda Apple Orchards (2,700 m)', t: 0.88 },
    ],
    signs: [
      {
        t: 0.16,
        shield: 'NH-5',
        title: 'Continuous NH-5 · Barog – Solan – Shimla',
        subtitle: 'Apple Orchards, Mist & Deodar Valleys · +7.9% Climbs',
        destinations: [
          { arrow: '↑', place: 'SOLAN · SHIMLA · NARKANDA', km: '65 km' },
        ],
      },
      {
        t: 0.78,
        shield: 'NARKANDA',
        title: 'Narkanda Alpine Ridge · Apple Country',
        subtitle: '2,700 m ASL · Himalayan Cedar & Orchard Overlook',
      },
    ],
    flyoverCrossings: [
      { t: 0.35, label: 'Solan Bypass NH-5 Grade-Separated Bridge', angleDeg: 85, width: 14, clearanceY: 8.8, interchangeStyle: 'trumpet' },
    ],
    tunnels: [
      { id: 'barog_tunnel', name: 'Barog Tunnel (NH-5, single-bore heritage)', tStart: 0.38, tEnd: 0.44 },
    ],
    nextOptions: [
      {
        targetSegmentId: 'nh5_rampur_bushahr',
        direction: 'straight',
        label: 'Straight: NH-5 Sutlej Valley → Rampur Bushahr',
        recommended: true,
      },
    ],
  },
  {
    id: 'nh5_rampur_bushahr',
    name: 'NH-5 · Narkanda – Kumarsain – Rampur Bushahr',
    region: 'Narkanda – Kumarsain – Sutlej Gorge – Rampur Bushahr, HP',
    roadClass: 'hill_myst',
    realKm: 62.0,
    speedLimitKmh: 62,
    simSpeedScale: 1.45,
    streetLightStyle: 'hill_bracket',
    bankAngle: 0.1,
    width: 11.5,
    hasMedian: false,
    elevated: false,
    gpsStart: [31.257, 77.46],
    gpsEnd: [31.449, 77.63],
    elevStartM: 2700,
    elevEndM: 1020,
    points: [
      [1100, 525.0, -23000],
      [1420, 470.0, -23600],
      [1240, 410.0, -24200],
      [1600, 340.0, -24900],
      [1480, 290.0, -25500],
      [1780, 260.0, -26100],
    ],
    features: [
      { id: 'sutlej_gorge_view', kind: 'landmark', name: 'Sutlej Gorge & Kinner Kailash View', t: 0.36 },
      { id: 'kumarsain_orchards', kind: 'landmark', name: 'Kumarsain Apple Belt', t: 0.58 },
      { id: 'rampur_bushahr_padola', kind: 'landmark', name: 'Rampur Bushahr · Padola Bazaar & Bushahr Palace', t: 0.96 },
    ],
    signs: [
      {
        t: 0.12,
        shield: 'NH-5',
        title: 'NH-5 · Rampur Bushahr',
        subtitle: 'Sutlej Valley Descent · Kinnaur Road Ahead · Apple Country',
        destinations: [{ arrow: '↑', place: 'RAMPUR BUSHAHR · KINNAUR', km: '62 km' }],
      },
      {
        t: 0.82,
        shield: 'RAMPUR',
        title: 'Rampur Bushahr · Sutlej River Terrace',
        subtitle: 'Padola Bazaar · Bushahr Palace · 1,020 m ASL',
      },
    ],
    nextOptions: [],
  },
  {
    id: 'uttarakhand_dehradun',
    name: 'Delhi–Dehradun & Uttarakhand Expy',
    region: 'Saharanpur – Rajaji Gorge – Dehradun – Mussoorie, UK',
    roadClass: 'expressway',
    realKm: 145.0,
    speedLimitKmh: 115,
    simSpeedScale: 1.0,
    streetLightStyle: 'ne5_angular_t',
    width: 24,
    hasMedian: true,
    elevated: false,
    gpsStart: [28.685, 77.018],
    gpsEnd: [30.3165, 78.0322],
    elevStartM: 220,
    elevEndM: 650,
    points: [
      [340, 3.0, -4550],
      [620, 10.0, -6100],
      [880, 22.0, -7900],
      [760, 38.0, -9600],
      [1020, 56.0, -11200],
      [940, 78.0, -12500],
    ],
    features: [
      { id: 'uk_toll', kind: 'toll', name: 'Delhi–Dehradun Rajaji Elevated Toll', t: 0.35 },
      { id: 'rishikesh_gateway', kind: 'landmark', name: 'Dehradun · Rishikesh · Mussoorie Foothills', t: 0.84 },
    ],
    signs: [
      {
        t: 0.25,
        shield: 'NE-3 / UK',
        title: 'Delhi–Dehradun Expressway',
        subtitle: 'Lush Green Sal Forests & Rajaji Elevated Corridor',
        destinations: [
          { arrow: '↑', place: 'DEHRADUN · RISHIKESH · MUSSOORIE', km: '92 km' },
        ],
      },
      {
        t: 0.78,
        shield: 'UK / DEH',
        title: 'Dehradun Valley & Mussoorie Ascent',
        subtitle: 'Peaceful Shivalik Sal & Himalayan Pine Canopy',
      },
    ],
    nextOptions: [],
  },
];

// NH-5 / hill safety limits: winding Himalayan sections are posted at 60-65 km/h
// (and hairpin spurs lower still) matching real HP/PWD signage, instead of the
// 82-115 km/h expressway-style limits some hill segments carried.
const NH5_HILL_SAFE_LIMIT_KMH = 62;
const NH5_HILL_SEGMENT_IDS = new Set([
  'pinjore_nh5',
  'himalayan_expy_dharampur',
  'nh5_dharampur_kumarhatti',
  'nh5_narkanda',
  'nh5_rampur_bushahr',
  'kasauli_old_mall',
  'kumarhatti_nahan_joharji',
  'joharji_tata_myst',
]);
for (const seg of RAW_SEGMENTS) {
  if (NH5_HILL_SEGMENT_IDS.has(seg.id)) {
    seg.speedLimitKmh = Math.min(seg.speedLimitKmh, NH5_HILL_SAFE_LIMIT_KMH);
  }
}

// Canonical primary corridor for cumulative kilometer measurement
export const CANONICAL_PATH_IDS = [
  'spr_gurugram',
  'dwarka_expy',
  'uer_ii',
  'uer_nh9_connector',
  'nh9_to_kmp',
  'delhi_katra_trans_haryana',
  'trans_haryana_north',
  'nh152_saha_road',
  'zirakpur_chd_border',
  'pinjore_nh5',
  'himalayan_expy_dharampur',
  'nh5_dharampur_kumarhatti',
  'kumarhatti_nahan_joharji',
  'joharji_tata_myst',
  'nh5_narkanda',
  'nh5_rampur_bushahr',
];

export function computeRouteCumulativeKm(segmentId: string, t: number): number {
  const preSumMap: Record<string, number> = {
    spr_gurugram: 0,
    dwarka_expy: 5,
    uer_ii: 29,
    kgp_uttarakhand: 55,
    uer_nh9_connector: 55,
    nh9_to_kmp: 67,
    delhi_katra_spur: 101,
    gt_road_north: 101,
    delhi_katra_trans_haryana: 101,
    trans_haryana_north: 176,
    nh152_saha_road: 281,
    chandigarh_dakshin_marg: 331,
    chandigarh_himalaya_marg: 343,
    chandigarh_jan_marg: 350.5,
    chandigarh_madhya_marg: 343,
    chandigarh_sarovar_path: 342,
    chandigarh_udyog_path: 345,
    chandigarh_sukhna_path: 344,
    uer2_kgp_cloverleaf_loop: 55,
    kmp_ne5_cloverleaf_loop: 101,
    kmp_gt_cloverleaf_slip: 101,
    saha_chd_cloverleaf_loop: 331,
    zirakpur_chd_border: 331,
    pinjore_nh5: 345,
    pinjore_parwanoo_bypass_ramp: 359,
    himalayan_expy_dharampur: 359,
    nh5_dharampur_kumarhatti: 372,
    kasauli_old_mall: 381.5,
    kumarhatti_nahan_joharji: 381.5,
    joharji_tata_myst: 393.5,
    nh5_narkanda: 400,
    nh5_rampur_bushahr: 465,
    amritsar_nh44: 331,
    uttarakhand_dehradun: 95,
  };
  const seg = RAW_SEGMENTS.find((s) => s.id === segmentId);
  const base = preSumMap[segmentId] ?? 0;
  return Number((base + (seg ? seg.realKm * t : 0)).toFixed(1));
}

function computeHintKm(segmentId: string, t: number): number {
  return computeRouteCumulativeKm(segmentId, t);
}

export interface RouteActScaleInfo {
  actNumber: number;
  actLabel: string;
  warpMultiplier: number;
  isWarp: boolean;
  badgeText: string;
}

export function computeRouteActScale(segmentId: string, t = 0): RouteActScaleInfo {
  const seg = RAW_SEGMENTS.find((s) => s.id === segmentId);
  const scale = Number((seg?.simSpeedScale ?? 1.0).toFixed(2));
  const clampedT = Math.max(0, Math.min(1, t));
  if (segmentId === 'spr_gurugram' || segmentId === 'dwarka_expy' || segmentId === 'uer_ii' || segmentId === 'uer_nh9_connector' || segmentId === 'nh9_to_kmp') {
    const isWarp = scale >= 1.3;
    return {
      actNumber: 1,
      actLabel: 'NCR Expressways',
      warpMultiplier: scale,
      isWarp,
      badgeText: isWarp ? `Act 1 · Warp ${scale.toFixed(1)}×` : `Act 1 · ${scale.toFixed(1)}×`,
    };
  }
  if (
    segmentId === 'delhi_katra_trans_haryana' ||
    segmentId === 'trans_haryana_north' ||
    segmentId === 'delhi_katra_spur' ||
    segmentId === 'gt_road_north' ||
    segmentId === 'kgp_uttarakhand'
  ) {
    return {
      actNumber: 2,
      actLabel: 'Haryana Plains',
      warpMultiplier: scale,
      isWarp: scale >= 1.3,
      badgeText: `Act 2 · Warp ${scale.toFixed(1)}×`,
    };
  }
  if (
    segmentId === 'nh152_saha_road' ||
    segmentId === 'zirakpur_chd_border' ||
    segmentId.startsWith('chandigarh_')
  ) {
    return {
      actNumber: 3,
      actLabel: segmentId.startsWith('chandigarh_') ? 'Chandigarh Grid' : 'Shivalik Foothills',
      warpMultiplier: scale,
      isWarp: scale >= 1.3,
      badgeText: scale >= 1.3 ? `Act 3 · Warp ${scale.toFixed(1)}×` : 'Act 3 · 1:1 Grid',
    };
  }
  if (segmentId === 'pinjore_nh5' || segmentId === 'himalayan_expy_dharampur') {
    const isSteepZone = segmentId === 'himalayan_expy_dharampur' && clampedT >= 0.45;
    return {
      actNumber: 4,
      actLabel: isSteepZone ? 'Dharampur Climb' : 'Himalayan Expy',
      warpMultiplier: scale,
      isWarp: scale >= 1.3,
      badgeText: 'Act 4 · 1.2× Foothills',
    };
  }
  return {
    actNumber: 5,
    actLabel: 'Kasauli Climb',
    warpMultiplier: scale,
    isWarp: false,
    badgeText: 'Act 5 · 1:1 Climb',
  };
}

export const LANDMARK_JUMPS: LandmarkJump[] = [
  { id: 'white_building', label: 'Tata Primanti (Sector 72)', segmentId: 'spr_gurugram', t: 0.02, odometerKmHint: 0.0 },
  { id: 'dwarka_expy', label: 'Dwarka Expy (NH-248BB)', segmentId: 'dwarka_expy', t: 0.05, odometerKmHint: computeHintKm('dwarka_expy', 0.05) },
  { id: 'uer_ii', label: 'UER II → NH-9 (SPUI Plaza)', segmentId: 'uer_ii', t: 0.68, odometerKmHint: computeHintKm('uer_ii', 0.68) },
  { id: 'kmp_junction', label: 'KMP / Katra / GT C-D Cloverleaf', segmentId: 'nh9_to_kmp', t: 0.76, odometerKmHint: computeHintKm('nh9_to_kmp', 0.76) },
  { id: 'kmp_loop', label: 'KMP 270° Banked Cloverleaf Loop', segmentId: 'kmp_ne5_cloverleaf_loop', t: 0.06, odometerKmHint: computeHintKm('kmp_ne5_cloverleaf_loop', 0.06) },
  { id: 'trans_haryana_mid', label: 'NE-5 / Trans-Haryana Midpoint', segmentId: 'delhi_katra_trans_haryana', t: 0.88, odometerKmHint: computeHintKm('delhi_katra_trans_haryana', 0.88) },
  { id: 'saha_road', label: 'Saha Road (NH-152 Diamond)', segmentId: 'nh152_saha_road', t: 0.25, odometerKmHint: computeHintKm('nh152_saha_road', 0.25) },
  { id: 'kasauli_65km_foothills', label: 'Quick Drive: Chandigarh Border → Kasauli (~65 km)', segmentId: 'zirakpur_chd_border', t: 0.10, odometerKmHint: computeHintKm('zirakpur_chd_border', 0.10) },
  { id: 'chandigarh_entry', label: 'Chandigarh Dakshin / Sarovar Path (Sec 20A/21D)', segmentId: 'chandigarh_dakshin_marg', t: 0.25, odometerKmHint: computeHintKm('chandigarh_dakshin_marg', 0.25) },
  { id: 'chandigarh_sarovar', label: 'Chandigarh Sarovar Path (Sec 35/21)', segmentId: 'chandigarh_sarovar_path', t: 0.15, odometerKmHint: computeHintKm('chandigarh_sarovar_path', 0.15) },
  { id: 'chandigarh_himalaya', label: 'Chandigarh Himalaya Marg (Sec 22)', segmentId: 'chandigarh_himalaya_marg', t: 0.42, odometerKmHint: computeHintKm('chandigarh_himalaya_marg', 0.42) },
  { id: 'chandigarh_s17', label: 'Chandigarh Jan Marg (Sector 17)', segmentId: 'chandigarh_jan_marg', t: 0.30, odometerKmHint: computeHintKm('chandigarh_jan_marg', 0.30) },
  { id: 'chandigarh_madhya', label: 'Chandigarh Madhya Marg', segmentId: 'chandigarh_madhya_marg', t: 0.42, odometerKmHint: computeHintKm('chandigarh_madhya_marg', 0.42) },
  { id: 'zirakpur', label: 'Zirakpur / CHD Directional-T (~67 km to Ridge)', segmentId: 'zirakpur_chd_border', t: 0.25, odometerKmHint: computeHintKm('zirakpur_chd_border', 0.25) },
  { id: 'pinjore_nh5', label: 'Pinjore Gardens & Foothill Tunnel (NH-5)', segmentId: 'pinjore_nh5', t: 0.38, odometerKmHint: computeHintKm('pinjore_nh5', 0.38) },
  { id: 'dharampur_dhaba', label: 'NH-5 Dharampur & Toy Train Ridge', segmentId: 'himalayan_expy_dharampur', t: 0.94, odometerKmHint: computeHintKm('himalayan_expy_dharampur', 0.94) },
  { id: 'dharampur_fork', label: 'Dharampur Fork: NH-5 Shimla vs Kasauli Spur', segmentId: 'nh5_dharampur_kumarhatti', t: 0.02, odometerKmHint: computeHintKm('nh5_dharampur_kumarhatti', 0.02) },
  { id: 'kasauli_ridge', label: 'Kasauli Heritage Ridge (1,820 m)', segmentId: 'kasauli_old_mall', t: 0.35, odometerKmHint: computeHintKm('kasauli_old_mall', 0.35) },
  { id: 'kumarhatti_nahan', label: 'Optional: Kumarhatti → Nahan Rd (12 km)', segmentId: 'kumarhatti_nahan_joharji', t: 0.04, odometerKmHint: computeHintKm('kumarhatti_nahan_joharji', 0.04) },
  { id: 'joharji_myst', label: 'Optional: Joharji → Tata Myst (6.5 km)', segmentId: 'joharji_tata_myst', t: 0.04, odometerKmHint: computeHintKm('joharji_tata_myst', 0.04) },
  { id: 'tata_myst_gate', label: 'Tata Myst Gate (Kasauli Estate)', segmentId: 'joharji_tata_myst', t: 0.94, odometerKmHint: computeHintKm('joharji_tata_myst', 0.94) },
  { id: 'nh5_narkanda', label: 'NH-5 Solan – Shimla → Narkanda (2,700 m)', segmentId: 'nh5_narkanda', t: 0.12, odometerKmHint: computeHintKm('nh5_narkanda', 0.12) },
  { id: 'shimla_ridge', label: 'Shimla Heritage Ridge (2,206 m)', segmentId: 'nh5_narkanda', t: 0.54, odometerKmHint: computeHintKm('nh5_narkanda', 0.54) },
  { id: 'rampur_bushahr', label: 'Rampur Bushahr · Sutlej Valley (1,020 m)', segmentId: 'nh5_rampur_bushahr', t: 0.94, odometerKmHint: computeHintKm('nh5_rampur_bushahr', 0.94) },
  { id: 'amritsar_golden', label: 'Amritsar · NH-44 Grand Trunk Plains (234 m)', segmentId: 'amritsar_nh44', t: 0.92, odometerKmHint: computeHintKm('amritsar_nh44', 0.92) },
  { id: 'uttarakhand_dehradun', label: 'Uttarakhand · Delhi–Dehradun Expy', segmentId: 'uttarakhand_dehradun', t: 0.22, odometerKmHint: computeHintKm('uttarakhand_dehradun', 0.22) },
];

export interface ChandigarhCrossAvenueDef {
  id: string;
  name: string;
  start: [number, number, number];
  end: [number, number, number];
  width: number;
}

export interface ChandigarhSectorDef {
  id: string;
  sectorNumber: string;
  title: string;
  center: [number, number, number];
  size: [number, number];
  parkGrassRatio: number;
  pinkBlossomWeight: number;
  buildingStyle: 'piazza' | 'residential' | 'garden' | 'institutional';
}

export const CHANDIGARH_CROSS_AVENUES: ChandigarhCrossAvenueDef[] = [
  {
    id: 'chd_sarovar_path',
    name: 'Sarovar Path (Sec 35B / 34A)',
    start: [-1140, 10.2, -16220],
    end: [-500, 10.2, -16220],
    width: 18,
  },
  {
    id: 'chd_udyog_path',
    name: 'Udyog Path (Sec 22C / 17)',
    start: [-1140, 12.1, -16500],
    end: [-500, 12.1, -16500],
    width: 18,
  },
  {
    id: 'chd_uttar_marg',
    name: 'Uttar Marg (Sec 10 / 9 / Capitol Complex)',
    start: [-1140, 14.1, -17080],
    end: [-500, 14.1, -17080],
    width: 22,
  },
  {
    id: 'chd_leisure_v4',
    name: 'V4 Boulevard (Sec 17 / 18 / 9 / 8)',
    start: [-1120, 13.4, -16840],
    end: [-500, 13.4, -16840],
    width: 15,
  },
  {
    id: 'chd_sukhna_path',
    name: 'Sukhna Path (Sec 17 / 26 / 8)',
    start: [-760, 12.5, -15940],
    end: [-760, 14.5, -17220],
    width: 18,
  },
  {
    id: 'chd_purv_marg',
    name: 'Purv Marg (Tribune / Ind. Area)',
    start: [-620, 11.4, -15920],
    end: [-620, 14.6, -17180],
    width: 20,
  },
];

export const CHANDIGARH_SECTORS: ChandigarhSectorDef[] = [
  {
    id: 'sec_35b',
    sectorNumber: 'SECTOR 35B',
    title: 'SECTOR 35B · KISAN BHAWAN',
    center: [-990, 10.0, -16100],
    size: [190, 180],
    parkGrassRatio: 0.62,
    pinkBlossomWeight: 0.55,
    buildingStyle: 'residential',
  },
  {
    id: 'sec_34a',
    sectorNumber: 'SECTOR 34A',
    title: 'SECTOR 34A · POLO GROUND',
    center: [-700, 10.2, -16080],
    size: [185, 175],
    parkGrassRatio: 0.72,
    pinkBlossomWeight: 0.45,
    buildingStyle: 'institutional',
  },
  {
    id: 'sec_22c',
    sectorNumber: 'SECTOR 22C',
    title: 'SECTOR 22C · AROMA CHOWK',
    center: [-1010, 11.4, -16360],
    size: [185, 185],
    parkGrassRatio: 0.58,
    pinkBlossomWeight: 0.68,
    buildingStyle: 'residential',
  },
  {
    id: 'sec_18',
    sectorNumber: 'SECTOR 18',
    title: 'SECTOR 18 · TAGORE & MARKET',
    center: [-690, 12.4, -16360],
    size: [180, 180],
    parkGrassRatio: 0.60,
    pinkBlossomWeight: 0.62,
    buildingStyle: 'residential',
  },
  {
    id: 'sec_17',
    sectorNumber: 'SECTOR 17',
    title: 'SECTOR 17 · PIAZZA & NEELAM',
    center: [-840, 12.8, -16690],
    size: [210, 195],
    parkGrassRatio: 0.52,
    pinkBlossomWeight: 0.5,
    buildingStyle: 'piazza',
  },
  {
    id: 'sec_16',
    sectorNumber: 'SECTOR 16',
    title: 'SECTOR 16 · ZAKIR ROSE GARDEN',
    center: [-1020, 13.4, -16710],
    size: [185, 175],
    parkGrassRatio: 0.88,
    pinkBlossomWeight: 0.82,
    buildingStyle: 'garden',
  },
  {
    id: 'sec_26',
    sectorNumber: 'SECTOR 26',
    title: 'SECTOR 26 · MADHYA MARG',
    center: [-570, 13.4, -16640],
    size: [180, 190],
    parkGrassRatio: 0.6,
    pinkBlossomWeight: 0.6,
    buildingStyle: 'institutional',
  },
  {
    id: 'sec_10',
    sectorNumber: 'SECTOR 10',
    title: 'SECTOR 10 · LEISURE VALLEY',
    center: [-1010, 13.9, -16960],
    size: [195, 175],
    parkGrassRatio: 0.85,
    pinkBlossomWeight: 0.78,
    buildingStyle: 'garden',
  },
  {
    id: 'sec_9',
    sectorNumber: 'SECTOR 9',
    title: 'SECTOR 9 · MADHYA CHOWK',
    center: [-810, 13.9, -16960],
    size: [185, 175],
    parkGrassRatio: 0.64,
    pinkBlossomWeight: 0.7,
    buildingStyle: 'institutional',
  },
  {
    id: 'sec_8',
    sectorNumber: 'SECTOR 8',
    title: 'SECTOR 8 · INNER MARKET',
    center: [-590, 13.9, -16960],
    size: [180, 175],
    parkGrassRatio: 0.6,
    pinkBlossomWeight: 0.66,
    buildingStyle: 'residential',
  },
  {
    id: 'sec_1_capitol',
    sectorNumber: 'SECTOR 1',
    title: 'CAPITOL COMPLEX · SECRETARIAT',
    center: [-840, 14.6, -17210],
    size: [280, 165],
    parkGrassRatio: 0.78,
    pinkBlossomWeight: 0.45,
    buildingStyle: 'institutional',
  },
];

export type SelectableDestinationId =
  | 'kasauli_ridge'
  | 'gurugram_cyberhub'
  | 'delhi_ncr'
  | 'chandigarh_s17'
  | 'shimla_ridge'
  | 'amritsar_golden'
  | 'nh5_narkanda'
  | 'rampur_bushahr'
  | 'pinjore_nh5'
  | 'dharampur'
  | 'kumarhatti'
  | 'tata_myst';

export interface SelectableDestinationDef {
  id: SelectableDestinationId;
  label: string;
  shortName: string;
  corridorTag: string;
  segmentId: string;
  targetT: number;
  targetKm: number;
  elevationM: number;
  isOptionalSpur?: boolean;
}

export const SELECTABLE_DESTINATIONS: SelectableDestinationDef[] = [
  {
    id: 'kasauli_ridge',
    label: 'Kasauli Heritage Ridge (1,820 m)',
    shortName: 'Kasauli',
    corridorTag: 'NH-5 + Old Mall Spine',
    segmentId: 'kasauli_old_mall',
    targetT: 0.96,
    targetKm: 397.5,
    elevationM: 1820,
  },
  {
    id: 'gurugram_cyberhub',
    label: 'Gurugram · Sector 72 / CyberHub (225 m)',
    shortName: 'Gurugram',
    corridorTag: 'NCR Origin Return',
    segmentId: 'spr_gurugram',
    targetT: 0.04,
    targetKm: 0.0,
    elevationM: 225,
  },
  {
    id: 'delhi_ncr',
    label: 'New Delhi · UER-II & IGI Corridor (229 m)',
    shortName: 'Delhi',
    corridorTag: 'Outer Delhi Ring',
    segmentId: 'uer_ii',
    targetT: 0.55,
    targetKm: 43.0,
    elevationM: 229,
  },
  {
    id: 'chandigarh_s17',
    label: 'Chandigarh Sector 17 Piazza (334 m)',
    shortName: 'Chandigarh',
    corridorTag: 'Sector Grid Exploration',
    segmentId: 'chandigarh_jan_marg',
    targetT: 0.52,
    targetKm: 346.0,
    elevationM: 334,
  },
  {
    id: 'shimla_ridge',
    label: 'Shimla Heritage Ridge (2,206 m)',
    shortName: 'Shimla',
    corridorTag: 'NH-5 Himalayan Crest',
    segmentId: 'nh5_narkanda',
    targetT: 0.54,
    targetKm: 435.0,
    elevationM: 2206,
  },
  {
    id: 'amritsar_golden',
    label: 'Amritsar · Golden Temple NH-44 (234 m)',
    shortName: 'Amritsar',
    corridorTag: 'Punjab GT Plains',
    segmentId: 'amritsar_nh44',
    targetT: 0.96,
    targetKm: 545.0,
    elevationM: 234,
    isOptionalSpur: true,
  },
  {
    id: 'nh5_narkanda',
    label: 'NH-5 Constant → Narkanda (2,700 m)',
    shortName: 'Narkanda NH-5',
    corridorTag: 'Continuous NH-5',
    segmentId: 'nh5_narkanda',
    targetT: 0.96,
    targetKm: 465.0,
    elevationM: 2700,
  },
  {
    id: 'pinjore_nh5',
    label: 'Pinjore Gardens (NH-5 Foothills)',
    shortName: 'Pinjore NH-5',
    corridorTag: 'NH-5 Foothill Gate',
    segmentId: 'pinjore_nh5',
    targetT: 0.72,
    targetKm: 356.0,
    elevationM: 560,
  },
  {
    id: 'dharampur',
    label: 'Dharampur (NH-5 Pine Ridge)',
    shortName: 'Dharampur',
    corridorTag: 'NH-5 Incline',
    segmentId: 'himalayan_expy_dharampur',
    targetT: 0.96,
    targetKm: 372.0,
    elevationM: 1218,
  },
  {
    id: 'kumarhatti',
    label: 'Kumarhatti Junction (NH-5 / Nahan)',
    shortName: 'Kumarhatti',
    corridorTag: 'NH-5 / Nahan Fork',
    segmentId: 'nh5_dharampur_kumarhatti',
    targetT: 0.96,
    targetKm: 381.5,
    elevationM: 1320,
  },
  {
    id: 'rampur_bushahr',
    label: 'Rampur Bushahr · Sutlej Valley (1,020 m)',
    shortName: 'Rampur',
    corridorTag: 'NH-5 Sutlej Continuation',
    segmentId: 'nh5_rampur_bushahr',
    targetT: 0.96,
    targetKm: 527.0,
    elevationM: 1020,
  },
  {
    id: 'tata_myst',
    label: 'Tata Myst Estate (Optional Nahan Spur)',
    shortName: 'Tata Myst',
    corridorTag: 'Optional Spur',
    segmentId: 'joharji_tata_myst',
    targetT: 0.96,
    targetKm: 400.0,
    elevationM: 1560,
    isOptionalSpur: true,
  },
];

export const PLAINS_MONOTONIC_SEGMENT_IDS: ReadonlySet<string> = new Set([
  'spr_gurugram',
  'dwarka_expy',
  'uer_ii',
  'uer_nh9_connector',
  'nh9_to_kmp',
  'delhi_katra_spur',
  'gt_road_north',
  'delhi_katra_trans_haryana',
  'trans_haryana_north',
  'nh152_saha_road',
  'zirakpur_chd_border',
  'amritsar_nh44',
]);

export function isPlainsSegment(segmentId: string): boolean {
  return PLAINS_MONOTONIC_SEGMENT_IDS.has(segmentId);
}

export function isMonotonicNonDecreasing(values: ReadonlyArray<number>, eps = 1e-4): boolean {
  for (let i = 1; i < values.length; i++) {
    if (values[i] + eps < values[i - 1]) return false;
  }
  return true;
}

export type CorridorDirectoryKind =
  | 'town'
  | 'junction'
  | 'interchange'
  | 'roundabout'
  | 'highway_change'
  | 'toll'
  | 'landmark';

export interface CorridorDirectoryEntry {
  id: string;
  order: number;
  kind: CorridorDirectoryKind;
  name: string;
  highway: string;
  region: string;
  segmentId: string;
  t: number;
  km: number;
  elevationM: number;
  speedLimitKmh: number;
  isOptionalSpur?: boolean;
  detail: string;
}

const DIRECTORY_SEGMENT_ORDER: ReadonlyArray<{ segmentId: string; isOptionalSpur?: boolean }> = [
  { segmentId: 'spr_gurugram' },
  { segmentId: 'dwarka_expy' },
  { segmentId: 'uer_ii' },
  { segmentId: 'uer_nh9_connector' },
  { segmentId: 'nh9_to_kmp' },
  { segmentId: 'kmp_ne5_cloverleaf_loop', isOptionalSpur: true },
  { segmentId: 'delhi_katra_spur', isOptionalSpur: true },
  { segmentId: 'delhi_katra_trans_haryana' },
  { segmentId: 'trans_haryana_north' },
  { segmentId: 'gt_road_north', isOptionalSpur: true },
  { segmentId: 'nh152_saha_road' },
  { segmentId: 'zirakpur_chd_border' },
  { segmentId: 'chandigarh_dakshin_marg', isOptionalSpur: true },
  { segmentId: 'chandigarh_himalaya_marg', isOptionalSpur: true },
  { segmentId: 'chandigarh_jan_marg', isOptionalSpur: true },
  { segmentId: 'chandigarh_madhya_marg', isOptionalSpur: true },
  { segmentId: 'pinjore_nh5' },
  { segmentId: 'himalayan_expy_dharampur' },
  { segmentId: 'kasauli_old_mall' },
  { segmentId: 'nh5_narkanda' },
  { segmentId: 'kumarhatti_nahan_joharji', isOptionalSpur: true },
  { segmentId: 'joharji_tata_myst', isOptionalSpur: true },
  { segmentId: 'uttarakhand_dehradun', isOptionalSpur: true },
];

/**
 * Generates the chronological Gurugram -> Kasauli / NH-5 route directory of highway transitions,
 * towns passed, major interchanges, Chandigarh chowk roundabouts, and toll plazas.
 */
export function buildCorridorDirectory(): CorridorDirectoryEntry[] {
  const entries: CorridorDirectoryEntry[] = [];
  let order = 1;

  for (const spec of DIRECTORY_SEGMENT_ORDER) {
    const seg = RAW_SEGMENTS.find((s) => s.id === spec.segmentId);
    if (!seg) continue;

    const startKm = computeRouteCumulativeKm(seg.id, 0);
    const kind: CorridorDirectoryKind =
      seg.id.includes('cloverleaf')
        ? 'interchange'
        : seg.id.startsWith('chandigarh_')
          ? 'town'
          : 'highway_change';

    entries.push({
      id: `dir_seg_${seg.id}`,
      order: order++,
      kind,
      name: seg.name,
      highway: seg.roadClass.toUpperCase().replace('_', ' '),
      region: seg.region,
      segmentId: seg.id,
      t: 0.04,
      km: startKm,
      elevationM: Math.round(seg.elevStartM),
      speedLimitKmh: seg.speedLimitKmh,
      isOptionalSpur: spec.isOptionalSpur,
      detail: `${seg.region} · ${seg.realKm} km · Limit ${seg.speedLimitKmh} km/h`,
    });

    if (seg.flyoverCrossings) {
      const styleNames: Record<InterchangeStyle, string> = {
        cloverleaf: 'CLOVERLEAF',
        cd_cloverleaf: 'C-D CLOVERLEAF',
        parclo: 'PARCLO',
        spui: 'SPUI',
        diamond: 'DIAMOND',
        trumpet: 'TRUMPET',
        directional_t: 'DIRECTIONAL-T',
        roundabout_interchange: 'ROUNDABOUT INTERCHANGE',
      };
      seg.flyoverCrossings.forEach((fly, idx) => {
        const st = fly.interchangeStyle ?? 'cloverleaf';
        entries.push({
          id: `dir_fly_${seg.id}_${idx}`,
          order: order++,
          kind: 'interchange',
          name: fly.label,
          highway: seg.name,
          region: seg.region,
          segmentId: seg.id,
          t: fly.t,
          km: computeRouteCumulativeKm(seg.id, fly.t),
          elevationM: Math.round(seg.elevStartM + (seg.elevEndM - seg.elevStartM) * fly.t),
          speedLimitKmh: seg.speedLimitKmh,
          isOptionalSpur: spec.isOptionalSpur,
          detail: `${styleNames[st]} interchange · ${fly.clearanceY ?? 10}m clearance`,
        });
      });
    }

    if (seg.tunnels) {
      seg.tunnels.forEach((tun, idx) => {
        const midT = (tun.tStart + tun.tEnd) * 0.5;
        entries.push({
          id: `dir_tun_${seg.id}_${idx}`,
          order: order++,
          kind: 'landmark',
          name: tun.name,
          highway: seg.name,
          region: seg.region,
          segmentId: seg.id,
          t: midT,
          km: computeRouteCumulativeKm(seg.id, midT),
          elevationM: Math.round(seg.elevStartM + (seg.elevEndM - seg.elevStartM) * midT),
          speedLimitKmh: seg.speedLimitKmh,
          isOptionalSpur: spec.isOptionalSpur,
          detail: tun.hasRailwayParallel
            ? 'Himalayan Twin Tunnel + Kalka–Shimla Toy Train'
            : 'Himalayan Expressway Ventilated Twin Tunnel',
        });
      });
    }

    if (seg.roundabouts) {
      seg.roundabouts.forEach((rb, idx) => {
        entries.push({
          id: `dir_rb_${seg.id}_${idx}`,
          order: order++,
          kind: 'roundabout',
          name: rb.name,
          highway: seg.name,
          region: seg.region,
          segmentId: seg.id,
          t: rb.t,
          km: computeRouteCumulativeKm(seg.id, rb.t),
          elevationM: Math.round(seg.elevStartM + (seg.elevEndM - seg.elevStartM) * rb.t),
          speedLimitKmh: seg.speedLimitKmh,
          isOptionalSpur: spec.isOptionalSpur,
          detail: `Chandigarh Rotary Chowk (R = ${rb.radius}m)`,
        });
      });
    }

    for (const feat of seg.features) {
      if (feat.kind === 'speed_breaker' || feat.kind === 'bounce') continue;
      const featKind: CorridorDirectoryKind =
        feat.kind === 'toll'
          ? 'toll'
          : feat.name.toLowerCase().includes('chowk') || feat.name.toLowerCase().includes('junction')
            ? 'junction'
            : 'landmark';
      entries.push({
        id: `dir_feat_${seg.id}_${feat.id}`,
        order: order++,
        kind: featKind,
        name: feat.name,
        highway: seg.name,
        region: seg.region,
        segmentId: seg.id,
        t: feat.t,
        km: computeRouteCumulativeKm(seg.id, feat.t),
        elevationM: Math.round(seg.elevStartM + (seg.elevEndM - seg.elevStartM) * feat.t),
        speedLimitKmh: seg.speedLimitKmh,
        isOptionalSpur: spec.isOptionalSpur,
        detail: `${feat.kind === 'toll' ? 'FASTag Plaza' : 'Route Waypoint'} · ${seg.region}`,
      });
    }
  }

  return entries;
}

export class RouteNetwork {
  readonly segments = new Map<string, RoadSegmentRuntime>();
  readonly segmentList: RoadSegmentRuntime[] = [];
  private _customPanPlan: CustomPanRoutePlan | null;
  private _unifiedPanPlan: CustomPanRoutePlan | null = null;
  readonly startSegmentId: string;
  readonly startPosition: THREE.Vector3;
  readonly spawnPosition: THREE.Vector3;

  constructor(customPanPlan?: CustomPanRoutePlan | null) {
    const useCustomSegments = Boolean(
      customPanPlan &&
        !customPanPlan.isCanonicalGurugramKasauli &&
        customPanPlan.segments.length > 0
    );
    this._customPanPlan = customPanPlan ?? null;
    const sourceDefs = useCustomSegments ? customPanPlan!.segments : RAW_SEGMENTS;
    this.startSegmentId = sourceDefs[0].id;

    for (const def of sourceDefs) {
      const runtime = this.createSegmentRuntime(def);
      this.segments.set(def.id, runtime);
      this.segmentList.push(runtime);
    }

    // Build automatic southbound return adjacency (prevOptions) for full round-trip driving
    this.rebuildReturnAdjacency(
      new Set(useCustomSegments ? sourceDefs.map((s) => s.id) : CANONICAL_PATH_IDS)
    );

    const startSeg = this.segments.get(this.startSegmentId)!;
    this.startPosition = startSeg.samples[0].position.clone();
    this.spawnPosition = this.sampleAtS(this.startSegmentId, SPAWN_S_METERS).position.clone();
  }

  private createSegmentRuntime(def: RoadSegmentDef): RoadSegmentRuntime {
    const vecs = def.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const curve = new THREE.CatmullRomCurve3(vecs, false, 'catmullrom', 0.45);
    if (vecs.length > 100) curve.arcLengthDivisions = vecs.length * 2;
    const worldLength = curve.getLength();
    const sampleCount = Math.max(48, Math.ceil(worldLength / 10));
    const samples: SampledPoint[] = [];
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i <= sampleCount; i++) {
      const t = i / sampleCount;
      const position = curve.getPointAt(t);
      const tangent = curve.getTangentAt(t).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
      samples.push({
        position,
        tangent,
        right,
        s: t * worldLength,
        t,
        kappa: 0,
      });
    }

    // Compute Menger signed curvature along Catmull-Rom samples
    for (let i = 1; i < samples.length - 1; i++) {
      samples[i].kappa = computeSignedCurvature2D(
        { x: samples[i - 1].position.x, z: samples[i - 1].position.z },
        { x: samples[i].position.x, z: samples[i].position.z },
        { x: samples[i + 1].position.x, z: samples[i + 1].position.z }
      );
    }

    // Live-world cross-section: rotation-minimising Bishop frames (never the
    // raw cross(tangent, up), which flips at inflections) with clothoid bank.
    applyBishopRoadFrames(samples, def.speedLimitKmh);

    // True WGS-84 Vincenty ellipsoid geodesic & 3D surface elevation distance
    const surfaceMetrics = compute3dSurfaceDistanceM(
      { lat: def.gpsStart[0], lon: def.gpsStart[1], elevationM: def.elevStartM },
      { lat: def.gpsEnd[0], lon: def.gpsEnd[1], elevationM: def.elevEndM },
      true
    );
    const aerialKm = Number(
      vincentyKm(def.gpsStart[0], def.gpsStart[1], def.gpsEnd[0], def.gpsEnd[1]).toFixed(2)
    );
    const surfaceKm = Number((surfaceMetrics.surfaceM / 1000).toFixed(2));
    const avgGradientPct = Number(
      (((def.elevEndM - def.elevStartM) / Math.max(100, def.realKm * 1000)) * 100).toFixed(2)
    );

    return {
      ...def,
      curve,
      worldLength,
      samples,
      aerialKm,
      surfaceKm,
      avgGradientPct,
      prevOptions: [],
    };
  }

  /** Rebuilds reverse-direction junction options from every segment's nextOptions. */
  private rebuildReturnAdjacency(canonicalIds: ReadonlySet<string>): void {
    const upVec = new THREE.Vector3(0, 1, 0);
    for (const seg of this.segmentList) {
      seg.prevOptions = [];
    }
    for (const seg of this.segmentList) {
      const incoming = this.segmentList.filter((other) =>
        other.nextOptions.some((o) => o.targetSegmentId === seg.id)
      );
      if (incoming.length === 0) continue;

      const southFwd = seg.samples[0].tangent.clone().negate();
      const southRight = new THREE.Vector3().crossVectors(southFwd, upVec).normalize();

      seg.prevOptions = incoming.map((other) => {
        const otherSouth = other.samples[other.samples.length - 1].tangent
          .clone()
          .negate();
        const dotR = otherSouth.dot(southRight);
        let direction: 'straight' | 'left' | 'right' = 'straight';
        if (dotR < -0.24) direction = 'left';
        else if (dotR > 0.24) direction = 'right';
        return {
          targetSegmentId: other.id,
          direction,
          label: `Return: ${other.name}`,
          recommended: canonicalIds.has(other.id),
        };
      });
      if (!seg.prevOptions.some((o) => o.recommended) && seg.prevOptions.length > 0) {
        seg.prevOptions[0].recommended = true;
      }
    }
  }

  /**
   * Appends new corridors to the persistent world. Existing segments are never
   * removed, so every drive request accumulates in one map instead of swapping
   * maps. Returns the ids that were actually added.
   */
  appendSegments(defs: readonly RoadSegmentDef[]): string[] {
    const added: string[] = [];
    for (const def of defs) {
      if (this.segments.has(def.id)) continue;
      const runtime = this.createSegmentRuntime(def);
      this.segments.set(def.id, runtime);
      this.segmentList.push(runtime);
      added.push(def.id);
    }
    if (added.length > 0) {
      this.rebuildReturnAdjacency(new Set(this.segmentList.map((seg) => seg.id)));
    }
    return added;
  }

  /** Points the plan/HUD at a route without rebuilding the world's segments. */
  setActivePanPlan(plan: CustomPanRoutePlan | null): void {
    this._customPanPlan = plan;
  }

  /**
   * Renames a segment in place, rewiring every junction option that referenced
   * it. Geometry and meshes are untouched, so the world does not need a rebuild.
   */
  renameSegment(oldId: string, newId: string): boolean {
    if (oldId === newId) return true;
    const segment = this.segments.get(oldId);
    if (!segment || this.segments.has(newId)) return false;
    this.segments.delete(oldId);
    segment.id = newId;
    this.segments.set(newId, segment);
    for (const other of this.segmentList) {
      for (const option of other.nextOptions) {
        if (option.targetSegmentId === oldId) option.targetSegmentId = newId;
      }
      for (const option of other.prevOptions) {
        if (option.targetSegmentId === oldId) option.targetSegmentId = newId;
      }
    }
    return true;
  }

  /** Deterministic archive namespace for one plan: city pair + rounded distance. */
  private panArchiveKey(plan: CustomPanRoutePlan): string {
    return `${plan.start.id}_${plan.end.id}_${Math.round(plan.roadKm)}`;
  }

  /**
   * Moves the currently active `pan_leg_*` segments into a per-city-pair
   * archive. This frees the legacy ids for the next route while keeping every
   * earlier corridor in the same network (never deleted).
   */
  archiveActivePanLegs(): string[] {
    const key = this._customPanPlan ? this.panArchiveKey(this._customPanPlan) : 'misc';
    const archived: string[] = [];
    for (const segment of [...this.segmentList]) {
      if (!/^pan_leg_/.test(segment.id)) continue;
      const base = `arch_${key}_${segment.id}`;
      let archiveId = base;
      let suffix = 2;
      while (this.segments.has(archiveId)) archiveId = `${base}_${suffix++}`;
      if (this.renameSegment(segment.id, archiveId)) archived.push(archiveId);
    }
    return archived;
  }

  /**
   * Activates a Pan plan on the persistent world. If that exact corridor was
   * driven before, its archived legs are renamed back to the legacy ids (no new
   * geometry). Otherwise the legs are appended with unique ids. `pan_leg_1..4`
   * always describe the active route, so legacy HUD/physics code keeps working.
   */
  activatePanBranch(plan: CustomPanRoutePlan): {
    added: string[];
    restored: boolean;
    archived: string[];
  } {
    const archived = this.archiveActivePanLegs();
    const key = this.panArchiveKey(plan);
    const expected = plan.segments.map((segment) => segment.id);
    const archiveIds = expected.map((id) => `arch_${key}_${id}`);
    const canRestore = archiveIds.every((id) => this.segments.has(id));
    let added: string[] = [];
    if (canRestore) {
      expected.forEach((id, index) => {
        this.renameSegment(archiveIds[index], id);
      });
    } else {
      added = this.appendSegments(plan.segments);
    }
    this._customPanPlan = plan;
    return { added, restored: canRestore, archived };
  }

  /** A plan resolved onto this network's canonical segments (no world rebuild). */
  setActiveUnifiedPlan(plan: CustomPanRoutePlan | null): void {
    this._unifiedPanPlan = plan;
  }

  get customPanPlan(): CustomPanRoutePlan | null {
    return this._customPanPlan;
  }

  get unifiedPanPlan(): CustomPanRoutePlan | null {
    return this._unifiedPanPlan;
  }

  private get activeRoutePlan(): CustomPanRoutePlan | null {
    return this._customPanPlan ?? this._unifiedPanPlan;
  }

  /** Fractional progress along a plan's segment list, weighted by real km. */
  private planProgressAt(plan: CustomPanRoutePlan, segmentId: string, t: number): number {
    const total = plan.segments.reduce((sum, seg) => sum + Math.max(1e-6, seg.realKm), 0);
    let cumulative = 0;
    for (const seg of plan.segments) {
      if (seg.id === segmentId) {
        return THREE.MathUtils.clamp(
          (cumulative + seg.realKm * THREE.MathUtils.clamp(t, 0, 1)) / Math.max(1e-6, total),
          0,
          1
        );
      }
      cumulative += seg.realKm;
    }
    return THREE.MathUtils.clamp(computeRouteCumulativeKm(segmentId, t) / 397.5, 0, 1);
  }

  get isCustomPanRoute(): boolean {
    return Boolean(this.customPanPlan && !this.customPanPlan.isCanonicalGurugramKasauli);
  }

  getPanProgressAt(segmentId: string, t: number): number {
    const clampedT = Math.max(0, Math.min(1, t));
    if (this.isCustomPanRoute) {
      const bounds: Record<string, [number, number]> = {
        pan_leg_1: [0.0, 0.25],
        pan_leg_2: [0.25, 0.5],
        pan_leg_3: [0.5, 0.75],
        pan_leg_4: [0.75, 1.0],
        pan_leg_4_alt: [0.75, 1.0],
      };
      const pair = bounds[segmentId];
      if (pair) {
        return THREE.MathUtils.clamp(
          pair[0] + (pair[1] - pair[0]) * clampedT,
          0,
          1
        );
      }
    }
    if (this._unifiedPanPlan) {
      return this.planProgressAt(this._unifiedPanPlan, segmentId, clampedT);
    }
    return THREE.MathUtils.clamp(
      computeRouteCumulativeKm(segmentId, clampedT) / 397.5,
      0,
      1
    );
  }

  /** Destination served by the current custom-pan segment (Y-ramp switches the active destination). */
  getPanDestination(segmentId: string): PanCity | null {
    if (this._unifiedPanPlan) {
      const plan = this._unifiedPanPlan;
      if (plan.alternateEnd && segmentId === plan.segments[plan.segments.length - 1]?.id) {
        return plan.alternateEnd;
      }
      return plan.end;
    }
    if (!this.isCustomPanRoute || !this.customPanPlan) return null;
    if (segmentId === 'pan_leg_4_alt' && this.customPanPlan.alternateEnd) {
      return this.customPanPlan.alternateEnd;
    }
    return this.customPanPlan.end;
  }

  /** Remaining road distance (km) along the active custom-pan spline to its served destination. */
  getPanRemainingKm(segmentId: string, t: number): number | null {
    if (this._unifiedPanPlan) {
      const plan = this._unifiedPanPlan;
      return Math.max(0, plan.roadKm * (1 - this.planProgressAt(plan, segmentId, t)));
    }
    if (!this.isCustomPanRoute || !this.customPanPlan) return null;
    const plan = this.customPanPlan;
    const clampedT = THREE.MathUtils.clamp(t, 0, 1);
    if (segmentId === 'pan_leg_4_alt') {
      const altKm = plan.alternateRealKm ?? plan.roadKm * 0.18;
      return Math.max(0, altKm * (1 - clampedT));
    }
    const progress = this.getPanProgressAt(segmentId, clampedT);
    return Math.max(0, plan.roadKm * (1 - progress));
  }

  getPanSampleAt(segmentId: string, t: number): PanInterpolatedSample | null {
    const plan = this.activeRoutePlan;
    if (!plan) return null;
    if (segmentId === 'pan_leg_4_alt' && plan.alternateFrom && plan.alternateEnd) {
      return interpolatePanRouteAtU(plan.alternateFrom, plan.alternateEnd, t);
    }
    const u = this.getPanProgressAt(segmentId, t);
    const sample = interpolatePanRouteAtU(plan.start, plan.end, u);
    const points = this.segments.get(segmentId)?.geoPoints;
    if (points && points.length > 1) {
      const f = Math.max(0, Math.min(1, t)) * (points.length - 1);
      const i = Math.min(points.length - 2, Math.floor(f));
      const a = points[i], b = points[i + 1], v = f - i;
      sample.lat = a.lat + (b.lat - a.lat) * v;
      sample.lon = a.lon + (b.lon - a.lon) * v;
      if (a.elevationM != null && b.elevationM != null) sample.elevationM = a.elevationM + (b.elevationM - a.elevationM) * v;
    }
    return sample;
  }

  getSegment(id: string): RoadSegmentRuntime {
    const seg = this.segments.get(id);
    if (!seg) throw new Error(`Unknown road segment: ${id}`);
    return seg;
  }

  getGpsAtPosition(segmentId: string, t: number): GpsReading {
    const panSample = this.getPanSampleAt(segmentId, t);
    if (panSample) {
      return {
        lat: panSample.lat,
        lon: panSample.lon,
        elevationM: panSample.elevationM,
      };
    }
    const seg = this.getSegment(segmentId);
    const clampedT = Math.max(0, Math.min(1, t));
    const lat = seg.gpsStart[0] + (seg.gpsEnd[0] - seg.gpsStart[0]) * clampedT;
    const lon = seg.gpsStart[1] + (seg.gpsEnd[1] - seg.gpsStart[1]) * clampedT;
    const elevationM = Math.round(
      seg.elevStartM + (seg.elevEndM - seg.elevStartM) * clampedT
    );
    return { lat, lon, elevationM };
  }

  sampleAtS(segmentId: string, s: number): SampledPoint {
    const seg = this.getSegment(segmentId);
    const clampedS = Math.max(0, Math.min(seg.worldLength, s));
    const u = clampedS / seg.worldLength;
    const idxFloat = u * (seg.samples.length - 1);
    const i0 = Math.min(seg.samples.length - 2, Math.floor(idxFloat));
    const i1 = i0 + 1;
    const alpha = idxFloat - i0;

    const p0 = seg.samples[i0];
    const p1 = seg.samples[i1];

    const position = new THREE.Vector3().lerpVectors(p0.position, p1.position, alpha);
    const tangent = new THREE.Vector3().lerpVectors(p0.tangent, p1.tangent, alpha).normalize();
    const right = new THREE.Vector3().lerpVectors(p0.right, p1.right, alpha).normalize();

    const kappa = p0.kappa + (p1.kappa - p0.kappa) * alpha;

    return {
      position,
      tangent,
      right,
      s: clampedS,
      t: u,
      kappa,
    };
  }

  getRoadSurfaceOffsetY(
    segmentId: string,
    s: number
  ): { dy: number; bumpStrength: number; kind: FeatureKind | null } {
    const seg = this.getSegment(segmentId);
    const t = s / seg.worldLength;
    let dy = 0;
    let bumpStrength = 0;
    let activeKind: FeatureKind | null = null;

    for (const f of seg.features) {
      if (f.kind === 'bounce') {
        const spanT = (f.spanMeters ?? 95) / seg.worldLength;
        const dt = Math.abs(t - f.t);
        if (dt < spanT * 0.5) {
          const phase = ((t - f.t) / (spanT * 0.5)) * Math.PI;
          const wave = Math.sin(phase * 2.5) * 0.24 * Math.cos(phase * 0.5);
          dy += wave;
          bumpStrength = Math.max(bumpStrength, Math.abs(wave));
          activeKind = 'bounce';
        }
      } else if (f.kind === 'speed_breaker') {
        const distMeters = Math.abs(t - f.t) * seg.worldLength;
        if (distMeters < 2.4) {
          const hump = Math.cos((distMeters / 2.4) * (Math.PI * 0.5)) * 0.16;
          dy += hump;
          bumpStrength = Math.max(bumpStrength, 1.0);
          activeKind = 'speed_breaker';
        }
      }
    }

    return { dy, bumpStrength, kind: activeKind };
  }

  /**
   * Computes true great-circle Haversine aerial distance in km from Spawn Origin (Gurugram Sector 72)
   * using real WGS-84 GPS coordinates without arbitrary linear shortcuts.
   */
  computeCorridorAerialKm(gps: GpsReading): number {
    const originLat = this.isCustomPanRoute
      ? this.customPanPlan!.start.lat
      : ORIGIN_GPS[0];
    const originLon = this.isCustomPanRoute
      ? this.customPanPlan!.start.lon
      : ORIGIN_GPS[1];
    const rawKm = haversineKm(originLat, originLon, gps.lat, gps.lon);
    if (rawKm < 0.14) return 0;
    return rawKm;
  }

  /**
   * Projects world coordinates into geographic lat/lon and evaluates spherical Haversine distance
   * from spawn origin.
   */
  computeAerialKmFromStart(worldPos: THREE.Vector3): number {
    const dx = worldPos.x - this.spawnPosition.x;
    const dz = worldPos.z - this.spawnPosition.z;
    if (Math.hypot(dx, dz) < 2.5) return 0;
    const spanX = TATA_MYST_WORLD_POS[0] - this.spawnPosition.x;
    const spanZ = TATA_MYST_WORLD_POS[2] - this.spawnPosition.z;
    const uZ = dz / spanZ;
    const uX = dx / Math.max(1, Math.abs(spanX));
    const lat = ORIGIN_GPS[0] + (TATA_MYST_GPS[0] - ORIGIN_GPS[0]) * uZ;
    const lon = ORIGIN_GPS[1] + (TATA_MYST_GPS[1] - ORIGIN_GPS[1]) * uX;
    return haversineKm(ORIGIN_GPS[0], ORIGIN_GPS[1], lat, lon);
  }

  /**
   * Computes multi-point upcoming destination distances (Road km, Haversine aerial km, Climb remaining, ETA).
   */
  computeUpcomingDestinations(
    currentCumulativeKm: number,
    currentElevationM: number,
    currentGps: GpsReading,
    cruiseSpeedKmh = 68,
    segmentId?: string
  ): DestinationEstimate[] {
    let targets: Array<{
      id: string;
      label: string;
      km: number;
      lat: number;
      lon: number;
      elevationM: number;
    }>;

    if (this.isCustomPanRoute && this.customPanPlan) {
      const plan = this.customPanPlan;
      const cityPath = getPanRouteCityPath(plan.start, plan.end);
      const cumKm: number[] = [0];
      for (let i = 1; i < cityPath.length; i++) {
        cumKm.push(
          cumKm[i - 1] +
            haversineKm(
              cityPath[i - 1].lat,
              cityPath[i - 1].lon,
              cityPath[i].lat,
              cityPath[i].lon
            ) *
              1.08
        );
      }
      const totalPathKm = Math.max(1, cumKm[cumKm.length - 1]);
      targets = cityPath.slice(1).map((city, idx) => ({
        id: `pan_city_${city.id}`,
        label:
          city.id === plan.end.id
            ? `${city.name} Arrival`
            : `${city.name}, ${city.state}`,
        km: Number(((cumKm[idx + 1] / totalPathKm) * plan.roadKm).toFixed(1)),
        lat: city.lat,
        lon: city.lon,
        elevationM: city.elevation_m,
      }));
      if (plan.alternateEnd && plan.alternateFrom) {
        const alt = plan.alternateEnd;
        const fromIdx = Math.max(0, cityPath.length - 2);
        const baseKm = (cumKm[fromIdx] / totalPathKm) * plan.roadKm;
        targets.push({
          id: `pan_city_${alt.id}`,
          label: `${alt.name} (Y-Ramp), ${alt.state}`,
          km: Number((baseKm + (plan.alternateRealKm ?? 0)).toFixed(1)),
          lat: alt.lat,
          lon: alt.lon,
          elevationM: alt.elevation_m,
        });
      }
    } else if (segmentId === 'amritsar_nh44') {
      targets = [
        { id: 'ludhiana', label: 'Ludhiana NH-44', km: 396, lat: 30.901, lon: 75.8573, elevationM: 244 },
        { id: 'jalandhar', label: 'Jalandhar GT', km: 458, lat: 31.326, lon: 75.5762, elevationM: 228 },
        { id: 'beas', label: 'Beas Bridge', km: 502, lat: 31.509, lon: 75.291, elevationM: 230 },
        { id: 'amritsar', label: 'Amritsar GT', km: 545, lat: 31.634, lon: 74.8723, elevationM: 234 },
      ];
    } else {
      targets = [
        { id: 'kmp', label: 'KMP (E-09)', km: 101, lat: 28.838, lon: 76.824, elevationM: 224 },
        { id: 'ambala', label: 'Ambala', km: 281, lat: 30.285, lon: 76.835, elevationM: 266 },
        { id: 'chandigarh', label: 'Chandigarh', km: 339, lat: 30.7398, lon: 76.7827, elevationM: 334 },
        { id: 'pinjore', label: 'Pinjore NH-5', km: 359, lat: 30.805, lon: 76.912, elevationM: 585 },
        { id: 'dharampur', label: 'Dharampur', km: 373, lat: 30.8984, lon: 77.0185, elevationM: 1180 },
        { id: 'kumarhatti', label: 'Kumarhatti', km: 381.5, lat: 30.892, lon: 76.994, elevationM: 1320 },
        { id: 'kasauli', label: 'Kasauli Ridge', km: 397.5, lat: 30.8984, lon: 76.9652, elevationM: 1820 },
        { id: 'narkanda', label: 'Narkanda NH-5', km: 446.5, lat: 31.257, lon: 77.46, elevationM: 2700 },
        { id: 'rampur', label: 'Rampur Bushahr', km: 508.5, lat: 31.449, lon: 77.63, elevationM: 1020 },
      ];
    }

    const effectiveSpeed = Math.max(36, Math.min(110, cruiseSpeedKmh));
    return targets
      .filter((wp) => wp.km > currentCumulativeKm + 0.4)
      .slice(0, 4)
      .map((wp) => {
        const roadKmRemaining = Number(Math.max(0, wp.km - currentCumulativeKm).toFixed(1));
        const aerialKmRemaining = Number(
          haversineKm(currentGps.lat, currentGps.lon, wp.lat, wp.lon).toFixed(1)
        );
        const climbRemainingM = Math.max(0, Math.round(wp.elevationM - currentElevationM));
        const hillFactor = wp.elevationM > 800 ? 1.35 : 1.0;
        const etaMin = Math.max(1, Math.round((roadKmRemaining / effectiveSpeed) * 60 * hillFactor));
        return {
          id: wp.id,
          label: wp.label,
          roadKmRemaining,
          aerialKmRemaining,
          climbRemainingM,
          etaMin,
          targetElevationM: wp.elevationM,
        };
      });
  }

  /**
   * Solves optimal multi-priority A* route between two corridor segments using real geodesic & terrain metrics.
   */
  solveAStarCorridorRoute(
    startSegId = 'spr_gurugram',
    goalSegId = 'kasauli_old_mall',
    priority: RoutePriorityPreset = 'scenic',
    closedSegments: ReadonlySet<string> = new Set()
  ): AStarResult | null {
    const nodes = new Map<string, AStarNodeHeuristic>();
    const edges: AStarEdgeInput[] = [];
    const scenicByClass: Record<RoadClass, number> = {
      urban: 56,
      expressway: 72,
      connector: 60,
      gt_road: 68,
      hill_nahan: 95,
      hill_myst: 97,
    };

    for (const seg of this.segmentList) {
      nodes.set(seg.id, {
        id: seg.id,
        lat: seg.gpsStart[0],
        lon: seg.gpsStart[1],
      });
    }
    const goalGoalId = '__goal__';
    const goalSeg = this.segments.get(goalSegId);
    if (!goalSeg) return null;
    nodes.set(goalGoalId, {
      id: goalGoalId,
      lat: goalSeg.gpsEnd[0],
      lon: goalSeg.gpsEnd[1],
    });

    for (const seg of this.segmentList) {
      const avgSpeed = Math.max(38, seg.speedLimitKmh * 0.78);
      const timeMin = (seg.realKm / avgSpeed) * 60;
      const elevGain = Math.max(0, seg.elevEndM - seg.elevStartM);
      const isChd = seg.id.startsWith('chandigarh_');
      const scenicScore = isChd ? 88 : scenicByClass[seg.roadClass];
      const riskScore =
        seg.roadClass === 'hill_myst'
          ? 7
          : seg.roadClass === 'hill_nahan'
            ? 6
            : seg.roadClass === 'gt_road'
              ? 4
              : 2;
      const energyCost = seg.realKm * 0.14 + elevGain * 0.012;

      if (seg.id === goalSegId) {
        edges.push({
          from: seg.id,
          to: goalGoalId,
          distanceKm: seg.realKm,
          timeMin,
          elevationGainM: elevGain,
          scenicScore,
          riskScore,
          energyCost,
          closed: closedSegments.has(seg.id),
        });
      }
      for (const nextOpt of seg.nextOptions) {
        edges.push({
          from: seg.id,
          to: nextOpt.targetSegmentId,
          distanceKm: seg.realKm,
          timeMin,
          elevationGainM: elevGain,
          scenicScore,
          riskScore,
          energyCost,
          closed: closedSegments.has(seg.id),
        });
      }
    }

    const res = findAStarRoute(startSegId, goalGoalId, nodes, edges, priority);
    if (!res) return null;
    return {
      ...res,
      path: res.path.filter((id) => id !== goalGoalId),
    };
  }

  chooseNextSegment(
    segmentId: string,
    steerIntent: number,
    laneOffset: number
  ): JunctionOption | null {
    const seg = this.getSegment(segmentId);
    if (seg.nextOptions.length === 0) return null;
    if (seg.nextOptions.length === 1) return seg.nextOptions[0];

    const bias =
      steerIntent !== 0
        ? steerIntent
        : Math.abs(laneOffset) > 2.2
          ? Math.sign(laneOffset)
          : 0;

    if (bias < 0) {
      const leftOpt = seg.nextOptions.find((o) => o.direction === 'left');
      if (leftOpt) return leftOpt;
    } else if (bias > 0) {
      const rightOpt = seg.nextOptions.find((o) => o.direction === 'right');
      if (rightOpt) return rightOpt;
    }

    return seg.nextOptions.find((o) => o.recommended) ?? seg.nextOptions[0];
  }

  choosePrevSegment(
    segmentId: string,
    steerIntent: number,
    laneOffset: number
  ): JunctionOption | null {
    const seg = this.getSegment(segmentId);
    if (seg.prevOptions.length === 0) return null;
    if (seg.prevOptions.length === 1) return seg.prevOptions[0];

    const bias =
      steerIntent !== 0
        ? steerIntent
        : Math.abs(laneOffset) > 2.2
          ? Math.sign(laneOffset)
          : 0;

    if (bias < 0) {
      const leftOpt = seg.prevOptions.find((o) => o.direction === 'left');
      if (leftOpt) return leftOpt;
    } else if (bias > 0) {
      const rightOpt = seg.prevOptions.find((o) => o.direction === 'right');
      if (rightOpt) return rightOpt;
    }

    return seg.prevOptions.find((o) => o.recommended) ?? seg.prevOptions[0];
  }

  /**
   * Computes deterministic Punjab–Himachal Shivalik topographic elevation around (x, z)
   * encoding Pinjore alluvial fan, Kaushalya Dam valley gorge, Parwanoo–Jabli foothills,
   * Dharampur saddle, Kumarhatti ridge, Nahan gorge, and Kasauli–Tata Myst massif.
   */
  getApproximateTerrainHeight(x: number, z: number): number {
    if (this.isCustomPanRoute && this.customPanPlan) {
      const plan = this.customPanPlan;
      const legBounds: Record<string, [number, number]> = {
        pan_leg_1: [0, 0.25],
        pan_leg_2: [0.25, 0.5],
        pan_leg_3: [0.5, 0.75],
        pan_leg_4: [0.75, 1],
        pan_leg_4_alt: [0.75, 1],
      };
      let bestD2 = Infinity;
      let bestU = 0;
      for (const seg of this.segmentList) {
        const pair = legBounds[seg.id];
        if (!pair) continue;
        const stride = Math.max(1, Math.floor(seg.samples.length / 96));
        for (let i = 0; i < seg.samples.length; i += stride) {
          const p = seg.samples[i];
          const dx = x - p.position.x;
          const dz = z - p.position.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            const t = i / Math.max(1, seg.samples.length - 1);
            bestU = pair[0] + (pair[1] - pair[0]) * t;
          }
        }
      }
      const smp = interpolatePanRouteAtU(plan.start, plan.end, bestU);
      const roadWorldY = Math.max(0, (smp.elevationM - 252) * 0.14);
      // Real regional elevation field from the surveyed city dataset: the terrain
      // massif around the road reflects actual North India topography, not just the
      // corridor's own height.
      const regionalWorldY = Math.max(0, (panRegionalElevationM(x, z) - 252) * 0.14);
      const mountainY = samplePanTerrainHeightM(
        x,
        z,
        regionalWorldY,
        smp.biomeWeights.aravalli_desert,
        smp.biomeWeights.high_himalaya,
        smp.biomeWeights.shivalik_foothills
      );
      // Relief ramps up with distance from the carriageway so jagged cut slopes
      // and ridges frame the highway instead of burying it under the mesh.
      const distToRoad = Number.isFinite(bestD2) ? Math.sqrt(bestD2) : 640;
      const t = Math.max(0, Math.min(1, (distToRoad - 34) / 430));
      const reliefBlend = t * t * (3 - 2 * t);
      const nearRoadY = roadWorldY - 0.35;
      return Math.max(0, nearRoadY + (mountainY - nearRoadY) * (0.02 + 0.98 * reliefBlend));
    }
    return terrainElevationPunjabHimachal(x, z);
  }

  /**
   * Computes ground floor Y for free-explore walking (supports terrain, road decks, and Chandigarh plaza/sector lawns).
   */
  getExploreGroundHeight(x: number, z: number, fallbackY = 0): number {
    let groundY = this.getApproximateTerrainHeight(x, z);
    let bestRoadY: number | null = null;
    let bestDistSq = Infinity;

    for (const seg of this.segmentList) {
      // Quick coarse Z bounding skip
      const z0 = seg.samples[0].position.z;
      const z1 = seg.samples[seg.samples.length - 1].position.z;
      const minZ = Math.min(z0, z1) - 180;
      const maxZ = Math.max(z0, z1) + 180;
      if (z < minZ || z > maxZ) continue;

      const stride = Math.max(1, Math.floor(seg.samples.length / 40));
      for (let i = 0; i < seg.samples.length; i += stride) {
        const sp = seg.samples[i].position;
        const dx = sp.x - x;
        const dz = sp.z - z;
        const dSq = dx * dx + dz * dz;
        const halfW = seg.width * 0.65 + 24;
        if (dSq < halfW * halfW && dSq < bestDistSq) {
          bestDistSq = dSq;
          bestRoadY = sp.y;
        }
      }
    }

    if (bestRoadY !== null) {
      groundY = Math.max(groundY, bestRoadY);
    } else if (groundY === 0 && fallbackY > 0 && z < -15700 && z > -17100) {
      // Keep Chandigarh grid terrace plateau smooth when walking inside Sector parks
      groundY = Math.max(groundY, fallbackY);
    }
    return groundY;
  }
}

/**
 * Real-world calibrated Punjab-to-Himachal (Pinjore -> Parwanoo -> Dharampur -> Kumarhatti -> Kasauli)
 * displacement elevation function in world meters (y = 0 at Gurugram plains, ~294m at Peace Home Kasauli),
 * backed by the deterministic geological eroded heightfield bake.
 */
export function terrainElevationPunjabHimachal(x: number, z: number): number {
  return sampleBakedTerrainHeightM(x, z);
}

