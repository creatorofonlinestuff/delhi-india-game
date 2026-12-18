import { ROUTE_SCHEMA_CONFIG } from '../config';

export interface RouteOrigin {
  lat: number;
  lon: number;
  elevM: number;
}

export interface RawOsmRoutePoint {
  lat: number;
  lon: number;
  s_m: number;
  heading: number;
  elev_m?: number | null;
  highway?: string | null;
  ref?: string | null;
  name?: string | null;
  lanes?: number | string | null;
  maxspeed?: number | string | null;
  bridge?: boolean | string | null;
  tunnel?: boolean | string | null;
  surface?: string | null;
  destination?: string | null;
  oneway?: boolean | string | null;
  junction?: string | null;
  toll?: boolean | string | null;
}

export interface RawOsmPointsRouteFile {
  version?: number;
  source: string;
  elevation_source?: string;
  total_m?: number;
  origin?: { lat: number; lon: number; elev_m?: number };
  points: RawOsmRoutePoint[];
}

export interface RawCorridorCarriageway {
  id: string;
  name?: string;
  direction?: 'forward' | 'reverse' | 'bidirectional';
  highway?: string | null;
  ref?: string | null;
  lane_width_m?: number;
  points: RawOsmRoutePoint[];
}

export interface RawCorridorRamp {
  id: string;
  name?: string;
  from_carriageway: string;
  to_carriageway: string;
  interchange_style?: string;
  points: RawOsmRoutePoint[];
}

export interface RawCorridorSpan {
  id?: string;
  name?: string;
  carriageway_id?: string;
  start_s_m: number;
  end_s_m: number;
  lanes?: number;
}

export interface RawCorridorToll {
  id: string;
  name: string;
  carriageway_id?: string;
  s_m: number;
  lanes: number;
}

export interface RawCorridorSign {
  id?: string;
  carriageway_id?: string;
  s_m: number;
  ref?: string | null;
  destinations: string[];
  gantry?: boolean;
}

export interface RawCorridorLandmark {
  id: string;
  name: string;
  kind?: string;
  lat: number;
  lon: number;
  s_m?: number;
  elev_m?: number | null;
}

export interface RawElevationSample {
  s_m: number;
  elev_m: number;
}

export interface RawStructuredCorridorRouteFile {
  version?: number;
  source: string;
  elevation_source?: string;
  total_m: number;
  origin?: { lat: number; lon: number; elev_m?: number };
  carriageways: RawCorridorCarriageway[];
  ramps?: RawCorridorRamp[];
  bridges?: RawCorridorSpan[];
  tunnels?: RawCorridorSpan[];
  tolls?: RawCorridorToll[];
  signs?: RawCorridorSign[];
  landmarks?: RawCorridorLandmark[];
  elevation_profile?: RawElevationSample[];
}

export interface NormalizedRoutePoint {
  index: number;
  lat: number;
  lon: number;
  sM: number;
  headingDeg: number;
  elevM: number | null;
  x: number;
  y: number;
  z: number;
  highway: string;
  ref: string | null;
  name: string | null;
  lanes: number;
  maxspeedKmh: number;
  bridge: boolean;
  tunnel: boolean;
  surface: string | null;
  destination: string | null;
  toll: boolean;
}

export interface NormalizedCarriageway {
  id: string;
  name: string;
  direction: 'forward' | 'reverse' | 'bidirectional';
  laneWidthM: number;
  totalLengthM: number;
  points: NormalizedRoutePoint[];
}

export interface NormalizedRamp {
  id: string;
  name: string;
  fromCarriageway: string;
  toCarriageway: string;
  interchangeStyle: string | null;
  totalLengthM: number;
  points: NormalizedRoutePoint[];
}

export interface NormalizedSpan {
  id: string;
  name: string;
  carriagewayId: string;
  startSM: number;
  endSM: number;
  lanes: number;
}

export interface NormalizedToll {
  id: string;
  name: string;
  carriagewayId: string;
  sM: number;
  lanes: number;
}

export interface NormalizedSign {
  id: string;
  carriagewayId: string;
  sM: number;
  ref: string | null;
  destinations: string[];
  gantry: boolean;
}

export interface NormalizedLandmark {
  id: string;
  name: string;
  kind: string;
  lat: number;
  lon: number;
  sM: number | null;
  elevM: number | null;
  x: number;
  y: number;
  z: number;
}

export interface HeadingContinuitySummary {
  maxStepDeltaDeg: number;
  sharpTurnIndices: number[];
  reversalIndices: number[];
}

export interface NormalizedRouteData {
  format: 'osm_points' | 'structured_corridor';
  version: number;
  source: string;
  elevationSource: string | null;
  origin: RouteOrigin;
  declaredTotalM: number | null;
  computedTotalM: number;
  geodesicTotalM: number;
  minLanes: number;
  maxLanes: number;
  carriageways: NormalizedCarriageway[];
  ramps: NormalizedRamp[];
  bridges: NormalizedSpan[];
  tunnels: NormalizedSpan[];
  tolls: NormalizedToll[];
  signs: NormalizedSign[];
  landmarks: NormalizedLandmark[];
  elevationProfile: Array<{ sM: number; elevM: number }>;
  headingStats: HeadingContinuitySummary;
}

export interface RouteProgressSample {
  carriagewayId: string;
  sM: number;
  totalM: number;
  remainingM: number;
  remainingKm: number;
  progress01: number;
  lat: number;
  lon: number;
  elevM: number | null;
  x: number;
  y: number;
  z: number;
  headingDeg: number;
  lanes: number;
  highway: string;
  ref: string | null;
  bridge: boolean;
  tunnel: boolean;
  maxspeedKmh: number;
}

export interface RouteValidationIssue {
  path: string;
  message: string;
}

export class RouteValidationError extends Error {
  readonly issues: RouteValidationIssue[];

  constructor(issues: RouteValidationIssue[]) {
    const summary = issues
      .slice(0, 5)
      .map((i) => `${i.path}: ${i.message}`)
      .join('; ');
    const extra = issues.length > 5 ? ` (+${issues.length - 5} more)` : '';
    super(`Invalid route.json (${issues.length} issue${issues.length === 1 ? '' : 's'}): ${summary}${extra}`);
    this.name = 'RouteValidationError';
    this.issues = issues;
  }
}

export type SafeRouteParseResult =
  | { ok: true; data: NormalizedRouteData }
  | { ok: false; error: string; issues: RouteValidationIssue[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDegrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function normalizeHeadingDeg(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod === 360 ? 0 : mod;
}

/**
 * Signed smallest angular change from `fromDeg` to `toDeg` in (-180, 180].
 * Positive = clockwise (right), negative = counter-clockwise (left).
 */
export function shortestHeadingDeltaDeg(fromDeg: number, toDeg: number): number {
  let diff = normalizeHeadingDeg(toDeg) - normalizeHeadingDeg(fromDeg);
  if (diff > 180) diff -= 360;
  if (diff <= -180) diff += 360;
  return diff;
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const a =
    sinLat * sinLat + Math.cos(phi1) * Math.cos(phi2) * sinLon * sinLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return ROUTE_SCHEMA_CONFIG.earthRadiusM * c;
}

export function computeCompassBearingDeg(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const dLon = toRadians(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return normalizeHeadingDeg(toDegrees(Math.atan2(y, x)));
}

/**
 * Equirectangular tangent-plane projection matching Three.js right-handed Y-up:
 * +X = East, -Z = North, +Y = elevation offset relative to origin.
 */
export function projectGpsToLocalWorld(
  lat: number,
  lon: number,
  elevM: number | null,
  origin: RouteOrigin
): { x: number; y: number; z: number } {
  const cosOrigin = Math.cos(toRadians(origin.lat));
  const x =
    toRadians(lon - origin.lon) *
    ROUTE_SCHEMA_CONFIG.earthRadiusM *
    cosOrigin;
  const z = -toRadians(lat - origin.lat) * ROUTE_SCHEMA_CONFIG.earthRadiusM;
  const y = elevM !== null ? elevM - origin.elevM : 0;
  return { x, y, z };
}

function parseOsmFlag(
  value: unknown,
  fieldPath: string,
  issues: RouteValidationIssue[]
): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === '' || trimmed === 'no' || trimmed === 'false' || trimmed === '0') {
      return false;
    }
    return true;
  }
  issues.push({
    path: fieldPath,
    message: `Expected boolean, string, or null; got ${typeof value}.`,
  });
  return false;
}

function parseOsmLanes(
  value: unknown,
  highway: string,
  fieldPath: string,
  issues: RouteValidationIssue[]
): number {
  if (value === null || value === undefined) {
    return ROUTE_SCHEMA_CONFIG.defaultLanesByHighway[highway] ?? 2;
  }
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      issues.push({
        path: fieldPath,
        message: 'Lane string must not be empty when specified.',
      });
      return 2;
    }
    // OSM occasionally uses semicolon/pipe separated lane counts like "3;2" or "4|1"
    const primaryToken = trimmed.split(/[;|,]/)[0].trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(primaryToken)) {
      issues.push({
        path: fieldPath,
        message: `Unparseable OSM lanes value "${value}".`,
      });
      return 2;
    }
    parsed = Number(primaryToken);
  } else {
    issues.push({
      path: fieldPath,
      message: `Expected number, numeric string, or null for lanes; got ${typeof value}.`,
    });
    return 2;
  }

  if (
    !Number.isFinite(parsed) ||
    !Number.isInteger(parsed) ||
    parsed < ROUTE_SCHEMA_CONFIG.minLanes ||
    parsed > ROUTE_SCHEMA_CONFIG.maxLanes
  ) {
    issues.push({
      path: fieldPath,
      message: `Lanes must be an integer between ${ROUTE_SCHEMA_CONFIG.minLanes} and ${ROUTE_SCHEMA_CONFIG.maxLanes}; got ${String(value)}.`,
    });
    return 2;
  }
  return parsed;
}

function parseOsmMaxSpeedKmh(
  value: unknown,
  highway: string,
  fieldPath: string,
  issues: RouteValidationIssue[]
): number {
  const fallback =
    ROUTE_SCHEMA_CONFIG.defaultSpeedLimitByHighwayKmh[highway] ?? 80;
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'number') {
    if (
      !Number.isFinite(value) ||
      value < ROUTE_SCHEMA_CONFIG.minSpeedLimitKmh ||
      value > ROUTE_SCHEMA_CONFIG.maxSpeedLimitKmh
    ) {
      issues.push({
        path: fieldPath,
        message: `maxspeed must be within ${ROUTE_SCHEMA_CONFIG.minSpeedLimitKmh}..${ROUTE_SCHEMA_CONFIG.maxSpeedLimitKmh} km/h; got ${value}.`,
      });
      return fallback;
    }
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) {
      issues.push({
        path: fieldPath,
        message: 'maxspeed string must not be empty when specified.',
      });
      return fallback;
    }
    if (trimmed === 'signals' || trimmed === 'variable' || trimmed === 'none') {
      return fallback;
    }
    if (trimmed.startsWith('in:')) {
      return fallback;
    }
    const mphMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*mph$/);
    if (mphMatch) {
      const kmh = Number(mphMatch[1]) * 1.60934;
      if (
        kmh < ROUTE_SCHEMA_CONFIG.minSpeedLimitKmh ||
        kmh > ROUTE_SCHEMA_CONFIG.maxSpeedLimitKmh
      ) {
        issues.push({
          path: fieldPath,
          message: `Converted maxspeed "${value}" is out of range.`,
        });
        return fallback;
      }
      return Math.round(kmh);
    }
    const kmhMatch = trimmed.match(/^(\d+(?:\.\d+)?)(?:\s*km\/?h)?$/);
    if (kmhMatch) {
      const kmh = Number(kmhMatch[1]);
      if (
        kmh < ROUTE_SCHEMA_CONFIG.minSpeedLimitKmh ||
        kmh > ROUTE_SCHEMA_CONFIG.maxSpeedLimitKmh
      ) {
        issues.push({
          path: fieldPath,
          message: `maxspeed "${value}" must be within ${ROUTE_SCHEMA_CONFIG.minSpeedLimitKmh}..${ROUTE_SCHEMA_CONFIG.maxSpeedLimitKmh}.`,
        });
        return fallback;
      }
      return kmh;
    }
    issues.push({
      path: fieldPath,
      message: `Unrecognized maxspeed value "${value}".`,
    });
    return fallback;
  }
  issues.push({
    path: fieldPath,
    message: `Expected number, string, or null for maxspeed; got ${typeof value}.`,
  });
  return fallback;
}

function validateOptionalString(
  value: unknown,
  fieldPath: string,
  issues: RouteValidationIssue[]
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    issues.push({
      path: fieldPath,
      message: `Expected string or null; got ${typeof value}.`,
    });
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateAndNormalizePointsArray(
  rawPoints: unknown,
  basePath: string,
  origin: RouteOrigin,
  defaultHighway: string | null,
  defaultRef: string | null,
  enforceGeodesicConsistency: boolean,
  issues: RouteValidationIssue[]
): {
  points: NormalizedRoutePoint[];
  geodesicTotalM: number;
  headingStats: HeadingContinuitySummary;
} {
  if (!Array.isArray(rawPoints) || rawPoints.length < 2) {
    issues.push({
      path: basePath,
      message: 'Points array must contain at least 2 points.',
    });
    return {
      points: [],
      geodesicTotalM: 0,
      headingStats: {
        maxStepDeltaDeg: 0,
        sharpTurnIndices: [],
        reversalIndices: [],
      },
    };
  }

  const normalized: NormalizedRoutePoint[] = [];
  let geodesicTotalM = 0;
  let maxStepDeltaDeg = 0;
  const sharpTurnIndices: number[] = [];
  const reversalIndices: number[] = [];

  for (let i = 0; i < rawPoints.length; i++) {
    const pPath = `${basePath}[${i}]`;
    const pt = rawPoints[i];
    if (!isPlainObject(pt)) {
      issues.push({ path: pPath, message: 'Point entry must be an object.' });
      continue;
    }

    const lat = pt.lat;
    const lon = pt.lon;
    const sM = pt.s_m;
    const heading = pt.heading;

    if (
      typeof lat !== 'number' ||
      !Number.isFinite(lat) ||
      lat < ROUTE_SCHEMA_CONFIG.minLatDeg ||
      lat > ROUTE_SCHEMA_CONFIG.maxLatDeg
    ) {
      issues.push({
        path: `${pPath}.lat`,
        message: `Latitude must be a finite number in [${ROUTE_SCHEMA_CONFIG.minLatDeg}, ${ROUTE_SCHEMA_CONFIG.maxLatDeg}].`,
      });
    }

    if (
      typeof lon !== 'number' ||
      !Number.isFinite(lon) ||
      lon < ROUTE_SCHEMA_CONFIG.minLonDeg ||
      lon > ROUTE_SCHEMA_CONFIG.maxLonDeg
    ) {
      issues.push({
        path: `${pPath}.lon`,
        message: `Longitude must be a finite number in [${ROUTE_SCHEMA_CONFIG.minLonDeg}, ${ROUTE_SCHEMA_CONFIG.maxLonDeg}].`,
      });
    }

    if (typeof sM !== 'number' || !Number.isFinite(sM) || sM < 0) {
      issues.push({
        path: `${pPath}.s_m`,
        message: 'Cumulative distance s_m must be a finite number >= 0.',
      });
    }

    if (
      typeof heading !== 'number' ||
      !Number.isFinite(heading) ||
      heading < 0 ||
      heading > 360
    ) {
      issues.push({
        path: `${pPath}.heading`,
        message: 'Heading must be a finite number in [0, 360].',
      });
    }

    let elevM: number | null = null;
    if (pt.elev_m !== undefined && pt.elev_m !== null) {
      if (
        typeof pt.elev_m !== 'number' ||
        !Number.isFinite(pt.elev_m) ||
        pt.elev_m < ROUTE_SCHEMA_CONFIG.minElevationM ||
        pt.elev_m > ROUTE_SCHEMA_CONFIG.maxElevationM
      ) {
        issues.push({
          path: `${pPath}.elev_m`,
          message: `Elevation must be a finite number in [${ROUTE_SCHEMA_CONFIG.minElevationM}, ${ROUTE_SCHEMA_CONFIG.maxElevationM}] m.`,
        });
      } else {
        elevM = pt.elev_m;
      }
    }

    const highway =
      validateOptionalString(pt.highway, `${pPath}.highway`, issues) ??
      defaultHighway ??
      'unclassified';
    const ref =
      validateOptionalString(pt.ref, `${pPath}.ref`, issues) ?? defaultRef;
    const name = validateOptionalString(pt.name, `${pPath}.name`, issues);
    const surface = validateOptionalString(pt.surface, `${pPath}.surface`, issues);
    const destination = validateOptionalString(
      pt.destination,
      `${pPath}.destination`,
      issues
    );
    const lanes = parseOsmLanes(pt.lanes, highway, `${pPath}.lanes`, issues);
    const maxspeedKmh = parseOsmMaxSpeedKmh(
      pt.maxspeed,
      highway,
      `${pPath}.maxspeed`,
      issues
    );
    const bridge = parseOsmFlag(pt.bridge, `${pPath}.bridge`, issues);
    const tunnel = parseOsmFlag(pt.tunnel, `${pPath}.tunnel`, issues);
    const toll = parseOsmFlag(pt.toll, `${pPath}.toll`, issues);

    const prev = normalized[normalized.length - 1];
    if (
      prev &&
      typeof sM === 'number' &&
      Number.isFinite(sM) &&
      typeof lat === 'number' &&
      Number.isFinite(lat) &&
      typeof lon === 'number' &&
      Number.isFinite(lon)
    ) {
      if (sM <= prev.sM) {
        issues.push({
          path: `${pPath}.s_m`,
          message: `Cumulative s_m must be strictly increasing (${sM} <= ${prev.sM}).`,
        });
      } else {
        const segGeoM = haversineMeters(prev.lat, prev.lon, lat, lon);
        geodesicTotalM += segGeoM;
        const deltaSm = sM - prev.sM;
        if (enforceGeodesicConsistency) {
          const allowedDiff = Math.max(
            ROUTE_SCHEMA_CONFIG.segmentLengthAbsToleranceM,
            Math.max(deltaSm, segGeoM) * ROUTE_SCHEMA_CONFIG.segmentLengthRelTolerance
          );
          if (Math.abs(deltaSm - segGeoM) > allowedDiff) {
            issues.push({
              path: `${pPath}.s_m`,
              message: `Segment delta s_m (${deltaSm.toFixed(1)} m) disagrees with geodesic coordinate distance (${segGeoM.toFixed(1)} m).`,
            });
          }
        }
      }
    }

    const validCoords =
      typeof lat === 'number' &&
      Number.isFinite(lat) &&
      typeof lon === 'number' &&
      Number.isFinite(lon);
    const projected = validCoords
      ? projectGpsToLocalWorld(lat, lon, elevM, origin)
      : { x: 0, y: 0, z: 0 };
    const normHeading =
      typeof heading === 'number' && Number.isFinite(heading)
        ? normalizeHeadingDeg(heading)
        : 0;

    if (prev && typeof heading === 'number' && Number.isFinite(heading)) {
      const absTurn = Math.abs(shortestHeadingDeltaDeg(prev.headingDeg, normHeading));
      if (absTurn > maxStepDeltaDeg) maxStepDeltaDeg = absTurn;
      if (absTurn >= ROUTE_SCHEMA_CONFIG.headingTurnWarningDeg) {
        sharpTurnIndices.push(i);
      }
      if (absTurn >= ROUTE_SCHEMA_CONFIG.headingReversalThresholdDeg) {
        reversalIndices.push(i);
      }
    }

    normalized.push({
      index: i,
      lat: typeof lat === 'number' ? lat : 0,
      lon: typeof lon === 'number' ? lon : 0,
      sM: typeof sM === 'number' ? sM : 0,
      headingDeg: normHeading,
      elevM,
      x: projected.x,
      y: projected.y,
      z: projected.z,
      highway,
      ref,
      name,
      lanes,
      maxspeedKmh,
      bridge,
      tunnel,
      surface,
      destination,
      toll,
    });
  }

  return {
    points: normalized,
    geodesicTotalM,
    headingStats: {
      maxStepDeltaDeg,
      sharpTurnIndices,
      reversalIndices,
    },
  };
}

function extractContiguousSpans(
  carriagewayId: string,
  points: NormalizedRoutePoint[],
  flagKey: 'bridge' | 'tunnel',
  prefix: string
): NormalizedSpan[] {
  const spans: NormalizedSpan[] = [];
  let startIdx: number | null = null;

  for (let i = 0; i < points.length; i++) {
    const active = points[i][flagKey];
    if (active && startIdx === null) {
      startIdx = i;
    } else if (!active && startIdx !== null) {
      const firstPt = points[startIdx];
      const lastPt = points[i - 1];
      spans.push({
        id: `${prefix}_${spans.length + 1}`,
        name: firstPt.name ?? `${flagKey === 'bridge' ? 'Bridge' : 'Tunnel'} ${spans.length + 1}`,
        carriagewayId,
        startSM: firstPt.sM,
        endSM: points[i].sM > lastPt.sM ? points[i].sM : lastPt.sM,
        lanes: firstPt.lanes,
      });
      startIdx = null;
    }
  }

  if (startIdx !== null) {
    const firstPt = points[startIdx];
    const lastPt = points[points.length - 1];
    spans.push({
      id: `${prefix}_${spans.length + 1}`,
      name: firstPt.name ?? `${flagKey === 'bridge' ? 'Bridge' : 'Tunnel'} ${spans.length + 1}`,
      carriagewayId,
      startSM: firstPt.sM,
      endSM: lastPt.sM,
      lanes: firstPt.lanes,
    });
  }

  return spans;
}

function extractSignsFromPoints(
  carriagewayId: string,
  points: NormalizedRoutePoint[]
): NormalizedSign[] {
  const signs: NormalizedSign[] = [];
  let prevDestination: string | null = null;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (!pt.destination || pt.destination === prevDestination) {
      if (!pt.destination) prevDestination = null;
      continue;
    }
    prevDestination = pt.destination;
    const destinations = pt.destination
      .split(/[;|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (destinations.length === 0) continue;
    signs.push({
      id: `sign_${carriagewayId}_${i}`,
      carriagewayId,
      sM: pt.sM,
      ref: pt.ref,
      destinations,
      gantry: pt.lanes >= 3 || pt.highway === 'motorway' || pt.highway === 'trunk',
    });
  }

  return signs;
}

function resolveOriginFromRaw(
  raw: Record<string, unknown>,
  firstPointCandidate: unknown,
  issues: RouteValidationIssue[]
): RouteOrigin {
  if (raw.origin !== undefined && raw.origin !== null) {
    if (!isPlainObject(raw.origin)) {
      issues.push({ path: 'origin', message: 'origin must be an object when provided.' });
    } else {
      const lat = raw.origin.lat;
      const lon = raw.origin.lon;
      const elev = raw.origin.elev_m;
      if (
        typeof lat !== 'number' ||
        !Number.isFinite(lat) ||
        lat < ROUTE_SCHEMA_CONFIG.minLatDeg ||
        lat > ROUTE_SCHEMA_CONFIG.maxLatDeg
      ) {
        issues.push({ path: 'origin.lat', message: 'Invalid origin.lat.' });
      }
      if (
        typeof lon !== 'number' ||
        !Number.isFinite(lon) ||
        lon < ROUTE_SCHEMA_CONFIG.minLonDeg ||
        lon > ROUTE_SCHEMA_CONFIG.maxLonDeg
      ) {
        issues.push({ path: 'origin.lon', message: 'Invalid origin.lon.' });
      }
      if (
        elev !== undefined &&
        elev !== null &&
        (typeof elev !== 'number' ||
          !Number.isFinite(elev) ||
          elev < ROUTE_SCHEMA_CONFIG.minElevationM ||
          elev > ROUTE_SCHEMA_CONFIG.maxElevationM)
      ) {
        issues.push({ path: 'origin.elev_m', message: 'Invalid origin.elev_m.' });
      }
      if (typeof lat === 'number' && typeof lon === 'number') {
        return {
          lat,
          lon,
          elevM: typeof elev === 'number' ? elev : ROUTE_SCHEMA_CONFIG.defaultOriginElevM,
        };
      }
    }
  }

  if (
    isPlainObject(firstPointCandidate) &&
    typeof firstPointCandidate.lat === 'number' &&
    Number.isFinite(firstPointCandidate.lat) &&
    typeof firstPointCandidate.lon === 'number' &&
    Number.isFinite(firstPointCandidate.lon)
  ) {
    const elev =
      typeof firstPointCandidate.elev_m === 'number' &&
      Number.isFinite(firstPointCandidate.elev_m)
        ? firstPointCandidate.elev_m
        : ROUTE_SCHEMA_CONFIG.defaultOriginElevM;
    return {
      lat: firstPointCandidate.lat,
      lon: firstPointCandidate.lon,
      elevM: elev,
    };
  }

  return {
    lat: ROUTE_SCHEMA_CONFIG.defaultOriginLat,
    lon: ROUTE_SCHEMA_CONFIG.defaultOriginLon,
    elevM: ROUTE_SCHEMA_CONFIG.defaultOriginElevM,
  };
}

function validateSpanList(
  rawSpans: unknown,
  pathPrefix: string,
  validCarriageways: Set<string>,
  defaultCarriagewayId: string,
  totalM: number,
  issues: RouteValidationIssue[]
): NormalizedSpan[] {
  if (rawSpans === undefined || rawSpans === null) return [];
  if (!Array.isArray(rawSpans)) {
    issues.push({ path: pathPrefix, message: 'Expected an array.' });
    return [];
  }
  const out: NormalizedSpan[] = [];
  for (let i = 0; i < rawSpans.length; i++) {
    const item = rawSpans[i];
    const p = `${pathPrefix}[${i}]`;
    if (!isPlainObject(item)) {
      issues.push({ path: p, message: 'Span entry must be an object.' });
      continue;
    }
    const startSM = item.start_s_m;
    const endSM = item.end_s_m;
    if (typeof startSM !== 'number' || !Number.isFinite(startSM) || startSM < 0) {
      issues.push({ path: `${p}.start_s_m`, message: 'start_s_m must be finite >= 0.' });
    }
    if (
      typeof endSM !== 'number' ||
      !Number.isFinite(endSM) ||
      (typeof startSM === 'number' && endSM <= startSM) ||
      (totalM > 0 && endSM > totalM + ROUTE_SCHEMA_CONFIG.totalLengthAbsToleranceM)
    ) {
      issues.push({
        path: `${p}.end_s_m`,
        message: 'end_s_m must be > start_s_m and within route length.',
      });
    }
    const cwId =
      typeof item.carriageway_id === 'string' && item.carriageway_id.trim()
        ? item.carriageway_id.trim()
        : defaultCarriagewayId;
    if (!validCarriageways.has(cwId)) {
      issues.push({
        path: `${p}.carriageway_id`,
        message: `Unknown carriageway_id "${cwId}".`,
      });
    }
    const lanes = parseOsmLanes(item.lanes, 'motorway', `${p}.lanes`, issues);
    out.push({
      id:
        typeof item.id === 'string' && item.id.trim()
          ? item.id.trim()
          : `${pathPrefix}_${i + 1}`,
      name:
        typeof item.name === 'string' && item.name.trim()
          ? item.name.trim()
          : `${pathPrefix} ${i + 1}`,
      carriagewayId: cwId,
      startSM: typeof startSM === 'number' ? startSM : 0,
      endSM: typeof endSM === 'number' ? endSM : 0,
      lanes,
    });
  }
  return out;
}

/**
 * Strictly validates and normalizes either:
 * 1) `osm_to_route.py` flat `{ source, total_m, points }` JSON, or
 * 2) Full structured corridor `{ source, total_m, carriageways, ramps, bridges, tunnels, tolls, signs, landmarks, elevation_profile }` JSON.
 * Throws `RouteValidationError` if any required fields, coordinates, monotonicity, lane tags, or lengths are invalid.
 */
export function validateAndNormalizeRouteJson(raw: unknown): NormalizedRouteData {
  const issues: RouteValidationIssue[] = [];

  if (!isPlainObject(raw)) {
    throw new RouteValidationError([
      { path: '$', message: 'Route JSON root must be a plain object.' },
    ]);
  }

  if (typeof raw.source !== 'string' || raw.source.trim().length === 0) {
    issues.push({
      path: 'source',
      message: 'Required non-empty attribution string (e.g. "OpenStreetMap contributors (ODbL)").',
    });
  }

  let version = 1;
  if (raw.version !== undefined) {
    if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) {
      issues.push({ path: 'version', message: 'version must be a positive integer.' });
    } else {
      version = raw.version;
    }
  }

  const elevationSource = validateOptionalString(
    raw.elevation_source,
    'elevation_source',
    issues
  );

  let declaredTotalM: number | null = null;
  if (raw.total_m !== undefined && raw.total_m !== null) {
    if (typeof raw.total_m !== 'number' || !Number.isFinite(raw.total_m) || raw.total_m <= 0) {
      issues.push({
        path: 'total_m',
        message: 'total_m must be a finite number > 0 when specified.',
      });
    } else {
      declaredTotalM = raw.total_m;
    }
  }

  const hasPointsFormat = Array.isArray(raw.points);
  const hasCarriagewaysFormat = Array.isArray(raw.carriageways);

  if (!hasPointsFormat && !hasCarriagewaysFormat) {
    issues.push({
      path: '$',
      message: 'Route JSON must include either a "points" array (osm_to_route.py) or a "carriageways" array.',
    });
    throw new RouteValidationError(issues);
  }

  const format: NormalizedRouteData['format'] = hasCarriagewaysFormat
    ? 'structured_corridor'
    : 'osm_points';

  let firstPointCandidate: unknown = null;
  if (hasPointsFormat && Array.isArray(raw.points) && raw.points.length > 0) {
    firstPointCandidate = raw.points[0];
  } else if (
    hasCarriagewaysFormat &&
    Array.isArray(raw.carriageways) &&
    isPlainObject(raw.carriageways[0]) &&
    Array.isArray(raw.carriageways[0].points)
  ) {
    firstPointCandidate = raw.carriageways[0].points[0];
  }

  const origin = resolveOriginFromRaw(raw, firstPointCandidate, issues);

  const carriageways: NormalizedCarriageway[] = [];
  let geodesicTotalM = 0;
  let maxStepDeltaDeg = 0;
  const sharpTurnIndices: number[] = [];
  const reversalIndices: number[] = [];

  if (format === 'osm_points') {
    const parsed = validateAndNormalizePointsArray(
      raw.points,
      'points',
      origin,
      null,
      null,
      true,
      issues
    );
    if (parsed.points.length >= 2) {
      const firstSm = parsed.points[0].sM;
      const lastSm = parsed.points[parsed.points.length - 1].sM;
      const lenM = Math.max(0, lastSm - firstSm);
      geodesicTotalM = parsed.geodesicTotalM;
      maxStepDeltaDeg = parsed.headingStats.maxStepDeltaDeg;
      sharpTurnIndices.push(...parsed.headingStats.sharpTurnIndices);
      reversalIndices.push(...parsed.headingStats.reversalIndices);

      carriageways.push({
        id: 'main',
        name: parsed.points[0].name ?? parsed.points[0].ref ?? 'Main OSM Corridor',
        direction: 'forward',
        laneWidthM: ROUTE_SCHEMA_CONFIG.defaultLaneWidthM,
        totalLengthM: lenM,
        points: parsed.points,
      });
    }
  } else {
    const rawCws = raw.carriageways as unknown[];
    if (rawCws.length === 0) {
      issues.push({
        path: 'carriageways',
        message: 'carriageways must contain at least 1 carriageway.',
      });
    }
    const seenIds = new Set<string>();
    for (let c = 0; c < rawCws.length; c++) {
      const cw = rawCws[c];
      const cwPath = `carriageways[${c}]`;
      if (!isPlainObject(cw)) {
        issues.push({ path: cwPath, message: 'Carriageway must be an object.' });
        continue;
      }
      const id =
        typeof cw.id === 'string' && cw.id.trim().length > 0 ? cw.id.trim() : '';
      if (!id) {
        issues.push({ path: `${cwPath}.id`, message: 'Required non-empty string id.' });
      } else if (seenIds.has(id)) {
        issues.push({ path: `${cwPath}.id`, message: `Duplicate carriageway id "${id}".` });
      } else {
        seenIds.add(id);
      }

      const directionRaw = cw.direction ?? 'forward';
      if (
        directionRaw !== 'forward' &&
        directionRaw !== 'reverse' &&
        directionRaw !== 'bidirectional'
      ) {
        issues.push({
          path: `${cwPath}.direction`,
          message: 'direction must be "forward", "reverse", or "bidirectional".',
        });
      }

      let laneWidthM: number = ROUTE_SCHEMA_CONFIG.defaultLaneWidthM;
      if (cw.lane_width_m !== undefined) {
        if (
          typeof cw.lane_width_m !== 'number' ||
          !Number.isFinite(cw.lane_width_m) ||
          cw.lane_width_m < 2.2 ||
          cw.lane_width_m > 5.5
        ) {
          issues.push({
            path: `${cwPath}.lane_width_m`,
            message: 'lane_width_m must be within 2.2..5.5 m.',
          });
        } else {
          laneWidthM = cw.lane_width_m;
        }
      }

      const cwHighway = validateOptionalString(cw.highway, `${cwPath}.highway`, issues);
      const cwRef = validateOptionalString(cw.ref, `${cwPath}.ref`, issues);
      const parsed = validateAndNormalizePointsArray(
        cw.points,
        `${cwPath}.points`,
        origin,
        cwHighway,
        cwRef,
        true,
        issues
      );

      if (parsed.points.length >= 2) {
        const lenM = Math.max(
          0,
          parsed.points[parsed.points.length - 1].sM - parsed.points[0].sM
        );
        if (c === 0) {
          geodesicTotalM = parsed.geodesicTotalM;
          maxStepDeltaDeg = parsed.headingStats.maxStepDeltaDeg;
          sharpTurnIndices.push(...parsed.headingStats.sharpTurnIndices);
          reversalIndices.push(...parsed.headingStats.reversalIndices);
        }
        carriageways.push({
          id: id || `cw_${c}`,
          name:
            validateOptionalString(cw.name, `${cwPath}.name`, issues) ??
            cwRef ??
            id ??
            `Carriageway ${c + 1}`,
          direction:
            directionRaw === 'reverse' || directionRaw === 'bidirectional'
              ? directionRaw
              : 'forward',
          laneWidthM,
          totalLengthM: lenM,
          points: parsed.points,
        });
      }
    }
  }

  const validCwIds = new Set(carriageways.map((c) => c.id));
  const primaryCw = carriageways[0];
  const computedTotalM = primaryCw ? primaryCw.totalLengthM : 0;

  if (declaredTotalM !== null && primaryCw) {
    const tol = Math.max(
      ROUTE_SCHEMA_CONFIG.totalLengthAbsToleranceM,
      declaredTotalM * ROUTE_SCHEMA_CONFIG.totalLengthRelTolerance
    );
    const spanEnd = primaryCw.points[primaryCw.points.length - 1].sM;
    if (Math.abs(declaredTotalM - spanEnd) > tol) {
      issues.push({
        path: 'total_m',
        message: `Declared total_m (${declaredTotalM.toFixed(1)} m) does not match end point s_m (${spanEnd.toFixed(1)} m) within ±${tol.toFixed(1)} m.`,
      });
    }
  }

  // Validate optional ramps
  const ramps: NormalizedRamp[] = [];
  if (raw.ramps !== undefined && raw.ramps !== null) {
    if (!Array.isArray(raw.ramps)) {
      issues.push({ path: 'ramps', message: 'ramps must be an array.' });
    } else {
      for (let r = 0; r < raw.ramps.length; r++) {
        const ramp = raw.ramps[r];
        const rPath = `ramps[${r}]`;
        if (!isPlainObject(ramp)) {
          issues.push({ path: rPath, message: 'Ramp entry must be an object.' });
          continue;
        }
        const id = typeof ramp.id === 'string' && ramp.id.trim() ? ramp.id.trim() : '';
        const fromCw =
          typeof ramp.from_carriageway === 'string' ? ramp.from_carriageway.trim() : '';
        const toCw =
          typeof ramp.to_carriageway === 'string' ? ramp.to_carriageway.trim() : '';
        if (!id) issues.push({ path: `${rPath}.id`, message: 'Ramp id required.' });
        if (!fromCw || !validCwIds.has(fromCw)) {
          issues.push({
            path: `${rPath}.from_carriageway`,
            message: `Unknown carriageway "${fromCw}".`,
          });
        }
        if (!toCw || !validCwIds.has(toCw)) {
          issues.push({
            path: `${rPath}.to_carriageway`,
            message: `Unknown carriageway "${toCw}".`,
          });
        }
        const parsedRamp = validateAndNormalizePointsArray(
          ramp.points,
          `${rPath}.points`,
          origin,
          'motorway_link',
          null,
          true,
          issues
        );
        if (parsedRamp.points.length >= 2) {
          ramps.push({
            id: id || `ramp_${r}`,
            name:
              validateOptionalString(ramp.name, `${rPath}.name`, issues) ??
              `Ramp ${r + 1}`,
            fromCarriageway: fromCw,
            toCarriageway: toCw,
            interchangeStyle: validateOptionalString(
              ramp.interchange_style,
              `${rPath}.interchange_style`,
              issues
            ),
            totalLengthM: Math.max(
              0,
              parsedRamp.points[parsedRamp.points.length - 1].sM -
                parsedRamp.points[0].sM
            ),
            points: parsedRamp.points,
          });
        }
      }
    }
  }

  const defaultCwId = primaryCw?.id ?? 'main';
  const explicitBridges = validateSpanList(
    raw.bridges,
    'bridges',
    validCwIds,
    defaultCwId,
    computedTotalM,
    issues
  );
  const explicitTunnels = validateSpanList(
    raw.tunnels,
    'tunnels',
    validCwIds,
    defaultCwId,
    computedTotalM,
    issues
  );

  // Extract bridges/tunnels/signs from point tags if not explicitly supplied
  const derivedBridges: NormalizedSpan[] = [];
  const derivedTunnels: NormalizedSpan[] = [];
  const derivedSigns: NormalizedSign[] = [];
  for (const cw of carriageways) {
    derivedBridges.push(...extractContiguousSpans(cw.id, cw.points, 'bridge', `${cw.id}_bridge`));
    derivedTunnels.push(...extractContiguousSpans(cw.id, cw.points, 'tunnel', `${cw.id}_tunnel`));
    derivedSigns.push(...extractSignsFromPoints(cw.id, cw.points));
  }

  // Validate optional tolls
  const tolls: NormalizedToll[] = [];
  if (raw.tolls !== undefined && raw.tolls !== null) {
    if (!Array.isArray(raw.tolls)) {
      issues.push({ path: 'tolls', message: 'tolls must be an array.' });
    } else {
      for (let i = 0; i < raw.tolls.length; i++) {
        const t = raw.tolls[i];
        const tp = `tolls[${i}]`;
        if (!isPlainObject(t)) {
          issues.push({ path: tp, message: 'Toll entry must be an object.' });
          continue;
        }
        const name = validateOptionalString(t.name, `${tp}.name`, issues);
        if (!name) issues.push({ path: `${tp}.name`, message: 'Toll name required.' });
        const sM = t.s_m;
        if (typeof sM !== 'number' || !Number.isFinite(sM) || sM < 0) {
          issues.push({ path: `${tp}.s_m`, message: 'Toll s_m must be finite >= 0.' });
        }
        const lanes = parseOsmLanes(t.lanes, 'motorway', `${tp}.lanes`, issues);
        const cwId =
          typeof t.carriageway_id === 'string' && t.carriageway_id.trim()
            ? t.carriageway_id.trim()
            : defaultCwId;
        if (!validCwIds.has(cwId)) {
          issues.push({ path: `${tp}.carriageway_id`, message: `Unknown carriageway "${cwId}".` });
        }
        tolls.push({
          id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `toll_${i + 1}`,
          name: name ?? `Toll Plaza ${i + 1}`,
          carriagewayId: cwId,
          sM: typeof sM === 'number' ? sM : 0,
          lanes,
        });
      }
    }
  }

  // Validate optional explicit signs
  const explicitSigns: NormalizedSign[] = [];
  if (raw.signs !== undefined && raw.signs !== null) {
    if (!Array.isArray(raw.signs)) {
      issues.push({ path: 'signs', message: 'signs must be an array.' });
    } else {
      for (let i = 0; i < raw.signs.length; i++) {
        const s = raw.signs[i];
        const sp = `signs[${i}]`;
        if (!isPlainObject(s)) {
          issues.push({ path: sp, message: 'Sign entry must be an object.' });
          continue;
        }
        const sM = s.s_m;
        if (typeof sM !== 'number' || !Number.isFinite(sM) || sM < 0) {
          issues.push({ path: `${sp}.s_m`, message: 'Sign s_m must be finite >= 0.' });
        }
        const cwId =
          typeof s.carriageway_id === 'string' && s.carriageway_id.trim()
            ? s.carriageway_id.trim()
            : defaultCwId;
        if (!validCwIds.has(cwId)) {
          issues.push({ path: `${sp}.carriageway_id`, message: `Unknown carriageway "${cwId}".` });
        }
        if (!Array.isArray(s.destinations) || s.destinations.length === 0) {
          issues.push({ path: `${sp}.destinations`, message: 'Sign destinations must be a non-empty array.' });
        }
        explicitSigns.push({
          id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `sign_${i + 1}`,
          carriagewayId: cwId,
          sM: typeof sM === 'number' ? sM : 0,
          ref: validateOptionalString(s.ref, `${sp}.ref`, issues),
          destinations: Array.isArray(s.destinations)
            ? s.destinations.map((d) => String(d).trim()).filter(Boolean)
            : [],
          gantry: Boolean(s.gantry),
        });
      }
    }
  }

  // Validate optional landmarks
  const landmarks: NormalizedLandmark[] = [];
  if (raw.landmarks !== undefined && raw.landmarks !== null) {
    if (!Array.isArray(raw.landmarks)) {
      issues.push({ path: 'landmarks', message: 'landmarks must be an array.' });
    } else {
      for (let i = 0; i < raw.landmarks.length; i++) {
        const lm = raw.landmarks[i];
        const lp = `landmarks[${i}]`;
        if (!isPlainObject(lm)) {
          issues.push({ path: lp, message: 'Landmark must be an object.' });
          continue;
        }
        const name = validateOptionalString(lm.name, `${lp}.name`, issues);
        if (!name) issues.push({ path: `${lp}.name`, message: 'Landmark name required.' });
        const lat = lm.lat;
        const lon = lm.lon;
        if (
          typeof lat !== 'number' ||
          !Number.isFinite(lat) ||
          lat < ROUTE_SCHEMA_CONFIG.minLatDeg ||
          lat > ROUTE_SCHEMA_CONFIG.maxLatDeg
        ) {
          issues.push({ path: `${lp}.lat`, message: 'Invalid landmark lat.' });
        }
        if (
          typeof lon !== 'number' ||
          !Number.isFinite(lon) ||
          lon < ROUTE_SCHEMA_CONFIG.minLonDeg ||
          lon > ROUTE_SCHEMA_CONFIG.maxLonDeg
        ) {
          issues.push({ path: `${lp}.lon`, message: 'Invalid landmark lon.' });
        }
        const elevM =
          typeof lm.elev_m === 'number' && Number.isFinite(lm.elev_m) ? lm.elev_m : null;
        const proj =
          typeof lat === 'number' && typeof lon === 'number'
            ? projectGpsToLocalWorld(lat, lon, elevM, origin)
            : { x: 0, y: 0, z: 0 };
        landmarks.push({
          id: typeof lm.id === 'string' && lm.id.trim() ? lm.id.trim() : `landmark_${i + 1}`,
          name: name ?? `Landmark ${i + 1}`,
          kind: validateOptionalString(lm.kind, `${lp}.kind`, issues) ?? 'landmark',
          lat: typeof lat === 'number' ? lat : 0,
          lon: typeof lon === 'number' ? lon : 0,
          sM: typeof lm.s_m === 'number' && Number.isFinite(lm.s_m) ? lm.s_m : null,
          elevM,
          x: proj.x,
          y: proj.y,
          z: proj.z,
        });
      }
    }
  }

  // Validate optional open-DEM elevation profile
  const elevationProfile: Array<{ sM: number; elevM: number }> = [];
  if (raw.elevation_profile !== undefined && raw.elevation_profile !== null) {
    if (!Array.isArray(raw.elevation_profile)) {
      issues.push({
        path: 'elevation_profile',
        message: 'elevation_profile must be an array.',
      });
    } else {
      for (let i = 0; i < raw.elevation_profile.length; i++) {
        const sample = raw.elevation_profile[i];
        const ep = `elevation_profile[${i}]`;
        if (!isPlainObject(sample)) {
          issues.push({ path: ep, message: 'Elevation sample must be an object.' });
          continue;
        }
        const sM = sample.s_m;
        const elevM = sample.elev_m;
        if (typeof sM !== 'number' || !Number.isFinite(sM) || sM < 0) {
          issues.push({ path: `${ep}.s_m`, message: 's_m must be finite >= 0.' });
        }
        if (
          typeof elevM !== 'number' ||
          !Number.isFinite(elevM) ||
          elevM < ROUTE_SCHEMA_CONFIG.minElevationM ||
          elevM > ROUTE_SCHEMA_CONFIG.maxElevationM
        ) {
          issues.push({ path: `${ep}.elev_m`, message: 'elev_m out of valid range.' });
        }
        if (
          i > 0 &&
          typeof sM === 'number' &&
          elevationProfile.length > 0 &&
          sM <= elevationProfile[elevationProfile.length - 1].sM
        ) {
          issues.push({
            path: `${ep}.s_m`,
            message: 'elevation_profile s_m must be strictly increasing.',
          });
        }
        if (typeof sM === 'number' && typeof elevM === 'number') {
          elevationProfile.push({ sM, elevM });
        }
      }
    }
  } else if (primaryCw) {
    for (const pt of primaryCw.points) {
      if (pt.elevM !== null) {
        elevationProfile.push({ sM: pt.sM, elevM: pt.elevM });
      }
    }
  }

  if (issues.length > 0) {
    throw new RouteValidationError(issues);
  }

  let minLanes = Number.POSITIVE_INFINITY;
  let maxLanes = 0;
  for (const cw of carriageways) {
    for (const pt of cw.points) {
      if (pt.lanes < minLanes) minLanes = pt.lanes;
      if (pt.lanes > maxLanes) maxLanes = pt.lanes;
    }
  }
  if (!Number.isFinite(minLanes)) minLanes = 2;
  if (maxLanes === 0) maxLanes = 2;

  return {
    format,
    version,
    source: (raw.source as string).trim(),
    elevationSource,
    origin,
    declaredTotalM,
    computedTotalM,
    geodesicTotalM,
    minLanes,
    maxLanes,
    carriageways,
    ramps,
    bridges: explicitBridges.length > 0 ? explicitBridges : derivedBridges,
    tunnels: explicitTunnels.length > 0 ? explicitTunnels : derivedTunnels,
    tolls,
    signs: explicitSigns.length > 0 ? explicitSigns : derivedSigns,
    landmarks,
    elevationProfile,
    headingStats: {
      maxStepDeltaDeg,
      sharpTurnIndices,
      reversalIndices,
    },
  };
}

export function safeValidateRouteJson(raw: unknown): SafeRouteParseResult {
  try {
    return {
      ok: true,
      data: validateAndNormalizeRouteJson(raw),
    };
  } catch (err) {
    if (err instanceof RouteValidationError) {
      return {
        ok: false,
        error: err.message,
        issues: err.issues,
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      issues: [{ path: '$', message: err instanceof Error ? err.message : String(err) }],
    };
  }
}

/**
 * Pure `routeProgress(s)` evaluator returning real remaining distance, progress [0..1],
 * interpolated coordinates, heading, and OSM road attributes at distance `sMeters`.
 */
export function evaluateRouteProgress(
  route: NormalizedRouteData,
  sMeters: number,
  carriagewayId?: string
): RouteProgressSample {
  const cw =
    (carriagewayId
      ? route.carriageways.find((c) => c.id === carriagewayId)
      : undefined) ?? route.carriageways[0];
  const pts = cw.points;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const clampedS = Math.max(first.sM, Math.min(last.sM, sMeters));
  const totalM = Math.max(1e-6, last.sM - first.sM);

  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].sM <= clampedS) lo = mid;
    else hi = mid;
  }

  const a = pts[lo];
  const b = pts[Math.min(pts.length - 1, lo + 1)];
  const span = Math.max(1e-6, b.sM - a.sM);
  const alpha = a === b ? 0 : Math.max(0, Math.min(1, (clampedS - a.sM) / span));

  const headingDelta = shortestHeadingDeltaDeg(a.headingDeg, b.headingDeg);
  const headingDeg = normalizeHeadingDeg(a.headingDeg + headingDelta * alpha);

  let elevM: number | null = null;
  if (a.elevM !== null && b.elevM !== null) {
    elevM = a.elevM + (b.elevM - a.elevM) * alpha;
  } else {
    elevM = a.elevM ?? b.elevM;
  }

  const remainingM = Math.max(0, last.sM - clampedS);

  return {
    carriagewayId: cw.id,
    sM: clampedS,
    totalM,
    remainingM,
    remainingKm: remainingM / 1000,
    progress01: Math.max(0, Math.min(1, (clampedS - first.sM) / totalM)),
    lat: a.lat + (b.lat - a.lat) * alpha,
    lon: a.lon + (b.lon - a.lon) * alpha,
    elevM,
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    z: a.z + (b.z - a.z) * alpha,
    headingDeg,
    lanes: a.lanes,
    highway: a.highway,
    ref: a.ref ?? b.ref,
    bridge: a.bridge,
    tunnel: a.tunnel,
    maxspeedKmh: a.maxspeedKmh,
  };
}

export async function loadRouteJsonFromUrl(
  url: string,
  fetchImpl: typeof fetch = fetch
): Promise<NormalizedRouteData> {
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`Failed to load route JSON from "${url}" (HTTP ${res.status}).`);
  }
  const parsed: unknown = await res.json();
  return validateAndNormalizeRouteJson(parsed);
}
