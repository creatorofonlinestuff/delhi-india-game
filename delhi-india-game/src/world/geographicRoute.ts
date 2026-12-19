export interface GeoPoint { lat: number; lon: number; elevationM?: number }
export interface GeographicRoute {
  points: GeoPoint[];
  distanceM: number;
  durationS: number;
  source: 'osrm';
}
/** Horizontal compression used to fit a regional route into the game world. */
export const GEOGRAPHIC_WORLD_SCALE = 0.05;

export function horizontalDistanceM(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function isGeoPoint(value: unknown): value is GeoPoint {
  if (!value || typeof value !== 'object') return false;
  const p = value as GeoPoint;
  return Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}

/** Resample by distance, retaining the routed shape at the requested resolution. */
export function resampleGeoRoute(points: GeoPoint[], spacingM: number): GeoPoint[] {
  if (points.length < 2 || spacingM <= 0) return points;
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1] + horizontalDistanceM(points[i - 1], points[i]));
  const total = cumulative[cumulative.length - 1];
  const count = Math.max(1, Math.ceil(total / spacingM));
  const result: GeoPoint[] = [];
  let j = 1;
  for (let i = 0; i <= count; i++) {
    const d = total * i / count;
    while (j < points.length - 1 && cumulative[j] < d) j++;
    const a = points[j - 1], b = points[j];
    const t = (d - cumulative[j - 1]) / Math.max(1e-9, cumulative[j] - cumulative[j - 1]);
    const p: GeoPoint = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    if (Number.isFinite(a.elevationM) && Number.isFinite(b.elevationM)) p.elevationM = a.elevationM! + (b.elevationM! - a.elevationM!) * t;
    result.push(p);
  }
  return result;
}
