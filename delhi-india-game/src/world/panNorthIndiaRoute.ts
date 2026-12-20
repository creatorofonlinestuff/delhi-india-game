import * as THREE from 'three';
import { haversineKm } from '../sim/mathModels';
import {
  junctionTangentLine,
  orientJunctionTangent,
  quinticHermitePoint,
} from './junctionContinuity';
import { type GeographicRoute, type GeoPoint, isGeoPoint, GEOGRAPHIC_WORLD_SCALE } from './geographicRoute';
import type {
  FlyoverCrossing,
  JunctionOption,
  RoadClass,
  RoadFeature,
  RoadSign,
} from './routeGraph';

export type PanBiomeKey = 'urban' | 'plains' | 'aravalli_desert' | 'shivalik_foothills' | 'high_himalaya';

export interface PanBiomeWeights {
  urban: number;
  plains: number;
  aravalli_desert: number;
  shivalik_foothills: number;
  high_himalaya: number;
}

export interface PanCity {
  id: string;
  name: string;
  state: string;
  lat: number;
  lon: number;
  elevation_m: number;
  road_lanes: number;
  curvature_factor: number;
  biome_weights: PanBiomeWeights;
  corridors: string[];
  treeDensity: number;
  index: number;
}

export interface PanInterpolatedSample {
  lat: number;
  lon: number;
  elevationM: number;
  biomeWeights: PanBiomeWeights;
  dominantBiome: PanBiomeKey;
  roadWidthM: number;
  treeDensity: number;
  curvatureFactor: number;
  fogColorHex: number;
}

export interface PanRouteSegmentDef {
  id: string;
  name: string;
  region: string;
  roadClass: RoadClass;
  realKm: number;
  speedLimitKmh: number;
  width: number;
  hasMedian: boolean;
  elevated: boolean;
  flyoverCrossings?: FlyoverCrossing[];
  yInterchange?: boolean; // true = 3D concrete Y-interchange with ramps
  gpsStart: [number, number];
  gpsEnd: [number, number];
  elevStartM: number;
  elevEndM: number;
  points: [number, number, number][];
  features: RoadFeature[];
  signs: RoadSign[];
  nextOptions: JunctionOption[];
  simSpeedScale?: number;
  geoPoints?: GeoPoint[];
}

export interface CustomPanRoutePlan {
  start: PanCity;
  end: PanCity;
  isCanonicalGurugramKasauli: boolean;
  segments: PanRouteSegmentDef[];
  roadKm: number;
  geodesicKm: number;
  peakElevationM: number;
  elevationGainM: number;
  targetMinutes: number;
  samples: PanInterpolatedSample[];
  corridorHeadline?: string;
  /** Optional second destination reachable by steering onto the Y-interchange ramp. */
  alternateEnd?: PanCity;
  alternateFrom?: PanCity;
  alternateRealKm?: number;
  geographicSource?: 'osrm';
}

interface CitySeed {
  id: string;
  name: string;
  state: string;
  lat: number;
  lon: number;
  elevation_m: number;
  road_lanes: number;
  curvature_factor: number;
  biome_weights: PanBiomeWeights;
  corridors: string[];
  treeDensity: number;
}

const CITY_SEEDS: CitySeed[] = [
  { id: 'gurugram', name: 'Gurugram', state: 'Haryana', lat: 28.4595, lon: 77.0266, elevation_m: 217, road_lanes: 4, curvature_factor: 0.12, biome_weights: { urban: 0.55, plains: 0.4, aravalli_desert: 0.03, shivalik_foothills: 0.02, high_himalaya: 0 }, corridors: ['NH-248BB', 'Dwarka Expressway'], treeDensity: 0.9 },
  { id: 'delhi', name: 'Delhi', state: 'Delhi NCR', lat: 28.6139, lon: 77.209, elevation_m: 216, road_lanes: 6, curvature_factor: 0.18, biome_weights: { urban: 0.58, plains: 0.32, aravalli_desert: 0.05, shivalik_foothills: 0.05, high_himalaya: 0 }, corridors: ['NH-44', 'NH-48'], treeDensity: 0.8 },
  { id: 'karnal', name: 'Karnal', state: 'Haryana', lat: 29.5596, lon: 77.3443, elevation_m: 243, road_lanes: 4, curvature_factor: 0.1, biome_weights: { urban: 0.15, plains: 0.6, aravalli_desert: 0.15, shivalik_foothills: 0.1, high_himalaya: 0 }, corridors: ['NH-44'], treeDensity: 0.7 },
  { id: 'chandigarh', name: 'Chandigarh', state: 'Chandigarh', lat: 30.7333, lon: 76.7666, elevation_m: 350, road_lanes: 4, curvature_factor: 0.2, biome_weights: { urban: 0.5, plains: 0.35, aravalli_desert: 0.1, shivalik_foothills: 0.05, high_himalaya: 0 }, corridors: ['NH-44', 'NH-5', 'Jan Marg'], treeDensity: 0.6 },
  { id: 'amritsar', name: 'Amritsar', state: 'Punjab', lat: 31.6767, lon: 74.7663, elevation_m: 234, road_lanes: 4, curvature_factor: 0.1, biome_weights: { urban: 0.5, plains: 0.3, aravalli_desert: 0.15, shivalik_foothills: 0.05, high_himalaya: 0 }, corridors: ['NH-44', 'Amritsar GT'], treeDensity: 0.7 },
  { id: 'jaipur', name: 'Jaipur', state: 'Rajasthan', lat: 26.9124, lon: 75.7873, elevation_m: 431, road_lanes: 4, curvature_factor: 0.2, biome_weights: { urban: 0.2, plains: 0.2, aravalli_desert: 0.5, shivalik_foothills: 0.1, high_himalaya: 0 }, corridors: ['NH-48', 'Rajasthan Expressway'], treeDensity: 0.5 },
  { id: 'udaipur', name: 'Udaipur', state: 'Rajasthan', lat: 24.9643, lon: 72.5726, elevation_m: 598, road_lanes: 4, curvature_factor: 0.2, biome_weights: { urban: 0.1, plains: 0.1, aravalli_desert: 0.5, shivalik_foothills: 0.3, high_himalaya: 0 }, corridors: ['NH-48'], treeDensity: 0.4 },
  { id: 'haridwar', name: 'Haridwar', state: 'Uttarakhand', lat: 30.0668, lon: 78.2947, elevation_m: 314, road_lanes: 4, curvature_factor: 0.15, biome_weights: { urban: 0.2, plains: 0.3, aravalli_desert: 0.05, shivalik_foothills: 0.45, high_himalaya: 0 }, corridors: ['NH-334', 'Haridwar Bypass'], treeDensity: 0.8 },
  { id: 'dehradun', name: 'Dehradun', state: 'Uttarakhand', lat: 30.325, lon: 77.7741, elevation_m: 640, road_lanes: 4, curvature_factor: 0.25, biome_weights: { urban: 0.2, plains: 0.2, aravalli_desert: 0.05, shivalik_foothills: 0.45, high_himalaya: 0.1 }, corridors: ['NH-7', 'Chakrata Road'], treeDensity: 1.0 },
  { id: 'rishikesh', name: 'Rishikesh', state: 'Uttarakhand', lat: 30.324, lon: 78.12, elevation_m: 372, road_lanes: 4, curvature_factor: 0.35, biome_weights: { urban: 0.1, plains: 0.1, aravalli_desert: 0.05, shivalik_foothills: 0.45, high_himalaya: 0.3 }, corridors: ['NH-7', 'Rishikesh–Badrinath Road'], treeDensity: 1.2 },
  { id: 'mussoorie', name: 'Mussoorie', state: 'Uttarakhand', lat: 30.376, lon: 77.9715, elevation_m: 2005, road_lanes: 2, curvature_factor: 0.4, biome_weights: { urban: 0.1, plains: 0.05, aravalli_desert: 0.05, shivalik_foothills: 0.45, high_himalaya: 0.35 }, corridors: ['Mussoorie Road'], treeDensity: 1.2 },
  { id: 'nainital', name: 'Nainital', state: 'Uttarakhand', lat: 29.2708, lon: 79.0193, elevation_m: 2084, road_lanes: 2, curvature_factor: 0.4, biome_weights: { urban: 0.05, plains: 0.1, aravalli_desert: 0.05, shivalik_foothills: 0.25, high_himalaya: 0.55 }, corridors: ['NH-109', 'Nainital Road'], treeDensity: 1.4 },
  { id: 'shimla', name: 'Shimla', state: 'Himachal', lat: 31.135, lon: 77.1717, elevation_m: 2276, road_lanes: 2, curvature_factor: 0.45, biome_weights: { urban: 0.05, plains: 0.05, aravalli_desert: 0.05, shivalik_foothills: 0.4, high_himalaya: 0.45 }, corridors: ['NH-5', 'Shimla Bypass'], treeDensity: 1.3 },
  { id: 'manali', name: 'Manali', state: 'Himachal', lat: 32.2396, lon: 77.1, elevation_m: 2050, road_lanes: 2, curvature_factor: 0.5, biome_weights: { urban: 0.05, plains: 0.05, aravalli_desert: 0.05, shivalik_foothills: 0.35, high_himalaya: 0.5 }, corridors: ['NH-3', 'Beas Road'], treeDensity: 1.5 },
  { id: 'kasauli', name: 'Kasauli', state: 'Himachal', lat: 30.9017, lon: 76.9647, elevation_m: 1795, road_lanes: 2, curvature_factor: 0.5, biome_weights: { urban: 0.05, plains: 0.05, aravalli_desert: 0.05, shivalik_foothills: 0.4, high_himalaya: 0.45 }, corridors: ['NH-5', 'Kasauli Ridge Road'], treeDensity: 1.4 },
  { id: 'leh', name: 'Leh', state: 'Ladakh', lat: 34.0168, lon: 77.7786, elevation_m: 3500, road_lanes: 2, curvature_factor: 0.6, biome_weights: { urban: 0.05, plains: 0.05, aravalli_desert: 0.05, shivalik_foothills: 0.3, high_himalaya: 0.55 }, corridors: ['NH-3', 'Leh–Manali Highway'], treeDensity: 0.3 },
  { id: 'jammu', name: 'Jammu', state: 'Jammu & Kashmir', lat: 32.5026, lon: 74.16, elevation_m: 327, road_lanes: 4, curvature_factor: 0.35, biome_weights: { urban: 0.25, plains: 0.3, aravalli_desert: 0.05, shivalik_foothills: 0.3, high_himalaya: 0.1 }, corridors: ['NH-44'], treeDensity: 0.9 },
  { id: 'gwalior', name: 'Gwalior', state: 'Madhya Pradesh', lat: 26.2183, lon: 78.1828, elevation_m: 196, road_lanes: 4, curvature_factor: 0.25, biome_weights: { urban: 0.2, plains: 0.4, aravalli_desert: 0.4, shivalik_foothills: 0, high_himalaya: 0 }, corridors: ['NH-44', 'Gwalior Road'], treeDensity: 0.6 },
  { id: 'bikaner', name: 'Bikaner', state: 'Rajasthan', lat: 28.0229, lon: 73.3119, elevation_m: 242, road_lanes: 4, curvature_factor: 0.2, biome_weights: { urban: 0.1, plains: 0.2, aravalli_desert: 0.6, shivalik_foothills: 0.1, high_himalaya: 0 }, corridors: ['NH-11'], treeDensity: 0.5 },
  { id: 'patiala', name: 'Patiala', state: 'Punjab', lat: 30.3398, lon: 76.3869, elevation_m: 258, road_lanes: 4, curvature_factor: 0.2, biome_weights: { urban: 0.25, plains: 0.5, aravalli_desert: 0.1, shivalik_foothills: 0.15, high_himalaya: 0 }, corridors: ['NH-7', 'Patiala Road'], treeDensity: 0.9 },
  { id: 'agra', name: 'Agra', state: 'Uttar Pradesh', lat: 27.1767, lon: 78.0081, elevation_m: 171, road_lanes: 4, curvature_factor: 0.15, biome_weights: { urban: 0.25, plains: 0.55, aravalli_desert: 0.2, shivalik_foothills: 0, high_himalaya: 0 }, corridors: ['Yamuna Expressway', 'NH-44'], treeDensity: 0.6 },
  { id: 'varanasi', name: 'Varanasi', state: 'Uttar Pradesh', lat: 25.3176, lon: 82.9739, elevation_m: 81, road_lanes: 4, curvature_factor: 0.1, biome_weights: { urban: 0.3, plains: 0.6, aravalli_desert: 0.1, shivalik_foothills: 0, high_himalaya: 0 }, corridors: ['NH-19', 'Ganges Road'], treeDensity: 0.5 },
  { id: 'allahabad', name: 'Prayagraj', state: 'Uttar Pradesh', lat: 25.4358, lon: 81.8463, elevation_m: 98, road_lanes: 4, curvature_factor: 0.1, biome_weights: { urban: 0.3, plains: 0.6, aravalli_desert: 0.1, shivalik_foothills: 0, high_himalaya: 0 }, corridors: ['NH-19', 'Yamuna Expressway'], treeDensity: 0.5 },
  { id: 'bhopal', name: 'Bhopal', state: 'Madhya Pradesh', lat: 23.2599, lon: 77.4126, elevation_m: 527, road_lanes: 4, curvature_factor: 0.2, biome_weights: { urban: 0.25, plains: 0.55, aravalli_desert: 0.2, shivalik_foothills: 0, high_himalaya: 0 }, corridors: ['NH-46'], treeDensity: 0.6 },
  { id: 'ludhiana', name: 'Ludhiana', state: 'Punjab', lat: 30.901, lon: 75.8573, elevation_m: 247, road_lanes: 4, curvature_factor: 0.15, biome_weights: { urban: 0.45, plains: 0.45, aravalli_desert: 0.1, shivalik_foothills: 0, high_himalaya: 0 }, corridors: ['NH-44'], treeDensity: 0.7 },
  { id: 'noida', name: 'Noida', state: 'Delhi NCR', lat: 28.5355, lon: 77.391, elevation_m: 200, road_lanes: 4, curvature_factor: 0.12, biome_weights: { urban: 0.55, plains: 0.4, aravalli_desert: 0.03, shivalik_foothills: 0.02, high_himalaya: 0 }, corridors: ['Noida Expressway'], treeDensity: 0.8 },
];

/**
 * Real North Indian highway adjacency graph. Routes are planned over these
 * corridors (Dijkstra weighted by geodesic distance) so city selections never
 * produce zig-zag detours through unrelated states.
 */
const CITY_LINKS: Record<string, string[]> = {
  gurugram: ['delhi', 'noida', 'jaipur', 'agra'],
  delhi: ['gurugram', 'noida', 'karnal', 'agra', 'haridwar', 'rishikesh'],
  noida: ['delhi', 'gurugram', 'agra'],
  karnal: ['delhi', 'chandigarh', 'patiala'],
  chandigarh: ['karnal', 'amritsar', 'ludhiana', 'patiala', 'kasauli', 'shimla', 'dehradun'],
  amritsar: ['chandigarh', 'ludhiana', 'jammu'],
  ludhiana: ['chandigarh', 'amritsar', 'patiala'],
  patiala: ['chandigarh', 'ludhiana', 'karnal'],
  jaipur: ['gurugram', 'udaipur', 'bikaner', 'agra'],
  udaipur: ['jaipur'],
  bikaner: ['jaipur'],
  agra: ['delhi', 'noida', 'jaipur', 'gwalior', 'allahabad'],
  gwalior: ['agra', 'bhopal'],
  bhopal: ['gwalior'],
  allahabad: ['agra', 'varanasi'],
  varanasi: ['allahabad'],
  haridwar: ['delhi', 'rishikesh', 'dehradun', 'nainital'],
  rishikesh: ['haridwar', 'dehradun', 'mussoorie', 'nainital', 'delhi'],
  dehradun: ['haridwar', 'rishikesh', 'mussoorie', 'nainital', 'chandigarh'],
  mussoorie: ['dehradun', 'rishikesh'],
  nainital: ['rishikesh', 'haridwar', 'dehradun'],
  kasauli: ['chandigarh', 'shimla'],
  shimla: ['chandigarh', 'kasauli', 'manali'],
  manali: ['shimla', 'leh'],
  leh: ['manali'],
  jammu: ['amritsar'],
};

function normalizeWeights(w: PanBiomeWeights): PanBiomeWeights {
  const sum =
    w.urban + w.plains + w.aravalli_desert + w.shivalik_foothills + w.high_himalaya;
  if (!(sum > 0)) {
    return { urban: 0.2, plains: 0.2, aravalli_desert: 0.2, shivalik_foothills: 0.1, high_himalaya: 0.2 };
  }
  return {
    urban: w.urban / sum,
    plains: w.plains / sum,
    aravalli_desert: w.aravalli_desert / sum,
    shivalik_foothills: w.shivalik_foothills / sum,
    high_himalaya: w.high_himalaya / sum,
  };
}

export const PAN_NORTH_INDIA_CITIES: PanCity[] = CITY_SEEDS.map((seed, index) => ({
  ...seed,
  index,
  biome_weights: normalizeWeights(seed.biome_weights),
}));

const CITY_BY_ID = new Map<string, PanCity>();
for (const city of PAN_NORTH_INDIA_CITIES) {
  CITY_BY_ID.set(city.id, city);
}

interface PreparedPanPath {
  path: PanCity[];
  cum: number[];
  totalKm: number;
}

// The city graph is immutable, so planned paths (and their cumulative km) are
// memoized. Terrain generation queries thousands of points per frame of build;
// without this each query re-ran Dijkstra over the whole network.
const panPathCache = new Map<string, PreparedPanPath>();

function storePanPath(path: PanCity[]): PreparedPanPath {
  const cum = pathCumulativeKm(path);
  const prepared: PreparedPanPath = {
    path,
    cum,
    totalKm: Math.max(1e-6, cum[cum.length - 1]),
  };
  panPathCache.set(`${path[0].id}:${path[path.length - 1].id}`, prepared);
  return prepared;
}

function getPreparedPanPath(start: PanCity, end: PanCity): PreparedPanPath {
  const key = `${start.id}:${end.id}`;
  const cached = panPathCache.get(key);
  if (cached) return cached;
  getPanRouteCityPath(start, end);
  return panPathCache.get(key) ?? storePanPath([start, end]);
}

export function getPanCityById(id: string): PanCity {
  const city = CITY_BY_ID.get(id);
  if (!city) throw new Error(`Unknown Pan-North city: ${id}`);
  return city;
}

/**
 * Undirected, de-duplicated highway adjacency edges for the whole Pan-North
 * India city graph. Used by the integrated planner map so every corridor of
 * the network is visible at once, not just the selected route.
 */
export function getPanCityLinks(): Array<[string, string]> {
  const seen = new Set<string>();
  const links: Array<[string, string]> = [];
  for (const [a, neighbours] of Object.entries(CITY_LINKS)) {
    for (const b of neighbours) {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push([a, b]);
    }
  }
  return links;
}

export function hermiteStep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function resolvePanCity(ref: PanCity | string): PanCity {
  return typeof ref === 'string' ? getPanCityById(ref) : ref;
}

/**
 * Computes the shortest logical highway path between two cities over the real
 * corridor adjacency graph. Returns an ordered list including both endpoints.
 */
export function getPanRouteCityPath(
  start: PanCity | string,
  end: PanCity | string
): PanCity[] {
  const s = resolvePanCity(start);
  const e = resolvePanCity(end);
  const cached = panPathCache.get(`${s.id}:${e.id}`);
  if (cached) return cached.path;
  if (s.id === e.id) return storePanPath([s]).path;

  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const unvisited = new Set<string>(PAN_NORTH_INDIA_CITIES.map((c) => c.id));
  dist.set(s.id, 0);

  while (unvisited.size > 0) {
    let u: string | null = null;
    let best = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id);
      if (d !== undefined && d < best) {
        best = d;
        u = id;
      }
    }
    if (u === null || u === e.id) break;
    unvisited.delete(u);
    const cu = CITY_BY_ID.get(u);
    if (!cu) continue;
    for (const nb of CITY_LINKS[u] ?? []) {
      if (!unvisited.has(nb)) continue;
      const cv = CITY_BY_ID.get(nb);
      if (!cv) continue;
      const nd = best + haversineKm(cu.lat, cu.lon, cv.lat, cv.lon);
      if (nd < (dist.get(nb) ?? Infinity)) {
        dist.set(nb, nd);
        prev.set(nb, u);
      }
    }
  }

  if (!prev.has(e.id)) {
    return storePanPath([s, e]).path;
  }
  const ids: string[] = [e.id];
  let cur = e.id;
  let guard = 0;
  while (cur !== s.id && guard++ < 64) {
    const p = prev.get(cur);
    if (!p) break;
    ids.unshift(p);
    cur = p;
  }
  return storePanPath(ids.map((id) => CITY_BY_ID.get(id) ?? s)).path;
}

function pathCumulativeKm(path: PanCity[]): number[] {
  const cum: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    cum.push(
      cum[i - 1] +
        haversineKm(path[i - 1].lat, path[i - 1].lon, path[i].lat, path[i].lon)
    );
  }
  return cum;
}

function dominantBiomeOf(w: PanBiomeWeights): PanBiomeKey {
  const keys: PanBiomeKey[] = ['urban', 'plains', 'aravalli_desert', 'shivalik_foothills', 'high_himalaya'];
  let best: PanBiomeKey = keys[0];
  let bestValue = -1;
  for (const key of keys) {
    if (w[key] > bestValue) {
      bestValue = w[key];
      best = key;
    }
  }
  return best;
}

const FOG_COLOR_BY_BIOME: Record<PanBiomeKey, [number, number, number]> = {
  urban: [0x9d, 0xa7, 0xb2],
  plains: [0xdb, 0xc9, 0xa1],
  aravalli_desert: [0xdb, 0xa2, 0x6a],
  shivalik_foothills: [0x8d, 0xa9, 0x9b],
  high_himalaya: [0xbc, 0xd6, 0xea],
};

export function panFogColorHex(weights: PanBiomeWeights, elevationM: number): number {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const key of Object.keys(FOG_COLOR_BY_BIOME) as PanBiomeKey[]) {
    const c = FOG_COLOR_BY_BIOME[key];
    const w = weights[key];
    r += c[0] * w;
    g += c[1] * w;
    b += c[2] * w;
  }
  // High-altitude air gets progressively crisper / paler blue with height.
  const altLift = Math.max(0, Math.min(1, (elevationM - 900) / 2600)) * 0.32;
  r = r * (1 - altLift) + 0xc4 * altLift;
  g = g * (1 - altLift) + 0xdc * altLift;
  b = b * (1 - altLift) + 0xee * altLift;
  return (
    (Math.max(0, Math.min(255, Math.round(r))) << 16) |
    (Math.max(0, Math.min(255, Math.round(g))) << 8) |
    Math.max(0, Math.min(255, Math.round(b)))
  );
}

function cityRoadWidth(city: PanCity): number {
  return city.road_lanes * 7.5;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function sampleFromCity(city: PanCity): PanInterpolatedSample {
  return {
    lat: city.lat,
    lon: city.lon,
    elevationM: city.elevation_m,
    biomeWeights: { ...city.biome_weights },
    dominantBiome: dominantBiomeOf(city.biome_weights),
    roadWidthM: cityRoadWidth(city),
    treeDensity: city.treeDensity,
    curvatureFactor: city.curvature_factor,
    fogColorHex: panFogColorHex(city.biome_weights, city.elevation_m),
  };
}

function blendSamples(a: PanCity, b: PanCity, t: number): PanInterpolatedSample {
  const w: PanBiomeWeights = {
    urban: lerp(a.biome_weights.urban, b.biome_weights.urban, t),
    plains: lerp(a.biome_weights.plains, b.biome_weights.plains, t),
    aravalli_desert: lerp(a.biome_weights.aravalli_desert, b.biome_weights.aravalli_desert, t),
    shivalik_foothills: lerp(a.biome_weights.shivalik_foothills, b.biome_weights.shivalik_foothills, t),
    high_himalaya: lerp(a.biome_weights.high_himalaya, b.biome_weights.high_himalaya, t),
  };
  const elevationM = lerp(a.elevation_m, b.elevation_m, t);
  return {
    lat: lerp(a.lat, b.lat, t),
    lon: lerp(a.lon, b.lon, t),
    elevationM,
    biomeWeights: w,
    dominantBiome: dominantBiomeOf(w),
    roadWidthM: lerp(cityRoadWidth(a), cityRoadWidth(b), t),
    treeDensity: lerp(a.treeDensity, b.treeDensity, t),
    curvatureFactor: lerp(a.curvature_factor, b.curvature_factor, t),
    fogColorHex: panFogColorHex(w, elevationM),
  };
}

function samplePathAtKm(
  path: PanCity[],
  cum: number[],
  km: number
): { sample: PanInterpolatedSample; segIndex: number; localT: number } {
  if (path.length === 1) {
    return { sample: sampleFromCity(path[0]), segIndex: 0, localT: 0 };
  }
  const total = cum[cum.length - 1];
  const k = Math.max(0, Math.min(total, km));
  let i = 0;
  while (i < path.length - 2 && cum[i + 1] < k) i++;
  const span = Math.max(1e-6, cum[i + 1] - cum[i]);
  const localT = Math.max(0, Math.min(1, (k - cum[i]) / span));
  return {
    sample: blendSamples(path[i], path[i + 1], localT),
    segIndex: i,
    localT,
  };
}

export function interpolatePanRouteAtU(
  start: PanCity | string,
  end: PanCity | string,
  u: number
): PanInterpolatedSample {
  const s = resolvePanCity(start);
  const e = resolvePanCity(end);
  const uc = Math.max(0, Math.min(1, u));
  const { path, cum, totalKm: total } = getPreparedPanPath(s, e);
  if (path.length === 1) return sampleFromCity(path[0]);
  const target = uc * total;
  let i = 0;
  while (i < path.length - 2 && cum[i + 1] < target) i++;
  const span = Math.max(1e-6, cum[i + 1] - cum[i]);
  const rawT = Math.max(0, Math.min(1, (target - cum[i]) / span));
  // Smooth C1 blend between waypoints while keeping exact city endpoints.
  return blendSamples(path[i], path[i + 1], hermiteStep(rawT));
}

export interface FrenetFrame {
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  binormal: THREE.Vector3;
  superelevationRad: number;
  curvatureKappa: number;
}

export function evaluateFrenetSerretAt(
  curve: THREE.CatmullRomCurve3,
  t: number,
  superelevationRad = 2.8
): FrenetFrame {
  const tc = Math.max(0, Math.min(1, t));
  const tangent = curve.getTangentAt(tc).normalize();
  const ref = new THREE.Vector3(0, 1, 0);
  if (Math.abs(tangent.dot(ref)) > 0.9) {
    ref.set(1, 0, 0);
  }
  const normal = new THREE.Vector3().crossVectors(tangent, ref).normalize();
  const binormal = new THREE.Vector3().crossVectors(tangent, normal).normalize();
  const h = Math.max(1e-3, Math.abs(tc) * 1e-3);
  const tPlus = curve.getTangentAt(Math.min(1, tc + h));
  const tMinus = curve.getTangentAt(Math.max(0, tc - h));
  const kappa = tPlus.sub(tMinus).length() / Math.max(2 * h, 1e-6);
  const sup = Math.max(-0.14, Math.min(0.14, kappa * 0.5));
  return { tangent, normal, binormal, superelevationRad: sup, curvatureKappa: kappa };
}

/** The one projection shared by the city graph, OSRM geometry and terrain. */
export const PAN_WORLD_UNITS_PER_DEG_LON = 3000;
export const PAN_WORLD_UNITS_PER_DEG_LAT = 800;
export const PAN_WORLD_ANCHOR = { lat: 30.0, lon: 77.0 } as const;
export const PAN_WORLD_ELEVATION_BASE_M = 252;
export const PAN_WORLD_ELEVATION_SCALE = 0.14;

export function panGeoToWorld(lat: number, lon: number, elevationM: number): [number, number, number] {
  return [
    (lon - PAN_WORLD_ANCHOR.lon) * PAN_WORLD_UNITS_PER_DEG_LON,
    Math.max(0, (elevationM - PAN_WORLD_ELEVATION_BASE_M) * PAN_WORLD_ELEVATION_SCALE),
    (PAN_WORLD_ANCHOR.lat - lat) * PAN_WORLD_UNITS_PER_DEG_LAT,
  ];
}

function cityWorldPoint(city: PanCity): [number, number, number] {
  return panGeoToWorld(city.lat, city.lon, city.elevation_m);
}

function worldPointFromSample(s: PanInterpolatedSample): [number, number, number] {
  return panGeoToWorld(s.lat, s.lon, s.elevationM);
}

function pickRoadClass(weights: PanBiomeWeights): RoadClass {
  if (weights.high_himalaya >= 0.34) return 'hill_myst';
  if (weights.shivalik_foothills >= 0.34) return 'hill_nahan';
  if (weights.aravalli_desert >= 0.34) return 'gt_road';
  if (weights.urban >= 0.45) return 'urban';
  return 'expressway';
}

function speedLimitFor(weights: PanBiomeWeights, elevationM: number): number {
  if (weights.high_himalaya >= 0.34 || elevationM > 1500) return 60;
  if (weights.shivalik_foothills >= 0.34) return 70;
  if (weights.urban >= 0.45) return 70;
  if (weights.aravalli_desert >= 0.34) return 90;
  return 100;
}

function cityNearestKm(path: PanCity[], cum: number[], km: number): PanCity {
  let best = path[0];
  let bestD = Infinity;
  for (let i = 0; i < path.length; i++) {
    const d = Math.abs(cum[i] - km);
    if (d < bestD) {
      bestD = d;
      best = path[i];
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// One Pan-North India map. Every highway edge between two cities has exactly
// one canonical geometry, generated deterministically from the city graph and
// cached forever. A drive is only a path through this map: two drives that
// share a corridor ride the exact same vertices, so the world never changes
// just because the user picked a different origin or destination.
// ---------------------------------------------------------------------------
const PAN_EDGE_SPACING_KM = 5;
const panEdgeCache = new Map<string, [number, number, number][]>();
const panJunctionTangentCache = new Map<string, [number, number]>();

function panJunctionTangent(city: PanCity): [number, number] {
  const cached = panJunctionTangentCache.get(city.id);
  if (cached) return cached;
  const node: [number, number] = [cityWorldPoint(city)[0], cityWorldPoint(city)[2]];
  const neighbors: [number, number][] = (CITY_LINKS[city.id] ?? []).map((id) => {
    const other = CITY_BY_ID.get(id);
    if (!other) return node;
    const p = cityWorldPoint(other);
    return [p[0], p[2]];
  });
  const line = junctionTangentLine(node, neighbors);
  const tangent: [number, number] = [line[0], line[1]];
  panJunctionTangentCache.set(city.id, tangent);
  return tangent;
}

function panEdgeSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}

function generatePanEdge(a: PanCity, b: PanCity): [number, number, number][] {
  const km = haversineKm(a.lat, a.lon, b.lat, b.lon);
  const count = Math.max(8, Math.min(56, Math.round(km / PAN_EDGE_SPACING_KM)));
  const [sx, sy, sz] = cityWorldPoint(a);
  const [ex, ey, ez] = cityWorldPoint(b);
  const dx = ex - sx;
  const dz = ez - sz;
  const len = Math.hypot(dx, dz) || 1;
  const perpX = -dz / len;
  const perpZ = dx / len;
  const seed = panEdgeSeed(a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`);
  const amp = 5 + 140 * Math.min(1, (a.curvature_factor + b.curvature_factor) * 0.5);
  const p0: [number, number] = [sx, sz];
  const p1: [number, number] = [ex, ez];
  const t0 = orientJunctionTangent(panJunctionTangent(a), p0, p1);
  const t1 = orientJunctionTangent(panJunctionTangent(b), p0, p1);
  const points: [number, number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const f = i / count;
    const [x, z] = quinticHermitePoint({
      p0,
      p1,
      t0,
      t1,
      k0: [0, 0],
      k1: [0, 0],
      length: len,
      u: f,
    });
    // C²-safe residual wiggle: sin³ has zero first and second derivatives at both ends.
    const envelope = Math.pow(Math.sin(Math.PI * f), 3);
    const wiggle =
      envelope *
      amp *
      0.55 *
      (Math.sin(f * Math.PI * 2 + seed) * 0.55 +
        Math.sin(f * Math.PI * 5.1 + seed * 1.7) * 0.3 +
        Math.cos(f * Math.PI * 9.3 - seed * 0.9) * 0.15);
    points.push([x + perpX * wiggle, sy + (ey - sy) * f, z + perpZ * wiggle]);
  }
  return points;
}

/** Canonical world-space vertices of one highway edge, oriented from → to. */
export function panEdgeWorldPoints(fromId: string, toId: string): [number, number, number][] {
  const from = getPanCityById(fromId);
  const to = getPanCityById(toId);
  const key = `${from.id}>${to.id}`;
  const cached = panEdgeCache.get(key);
  if (cached) return cached;
  const [a, b] = from.id < to.id ? [from, to] : [to, from];
  const baseKey = `${a.id}>${b.id}`;
  let base = panEdgeCache.get(baseKey);
  if (!base) {
    base = generatePanEdge(a, b);
    panEdgeCache.set(baseKey, base);
  }
  const oriented = from.id === a.id ? base : base.slice().reverse();
  panEdgeCache.set(key, oriented);
  return oriented;
}

/** The single global polyline for a city path, stitched from canonical edges. */
export function panPathWorldPolyline(pathIds: string[]): [number, number, number][] {
  if (pathIds.length === 0) return [];
  if (pathIds.length === 1) return [cityWorldPoint(getPanCityById(pathIds[0]))];
  const out: [number, number, number][] = [];
  for (let i = 1; i < pathIds.length; i++) {
    const edge = panEdgeWorldPoints(pathIds[i - 1], pathIds[i]);
    for (let j = 0; j < edge.length; j++) {
      if (j === 0 && out.length > 0) continue;
      out.push(edge[j]);
    }
  }
  return out;
}

function legPoints(
  path: PanCity[],
  cum: number[],
  totalKm: number,
  uStart: number,
  uEnd: number,
  legIndex: number
): {
  points: [number, number, number][];
  startSample: PanInterpolatedSample;
  endSample: PanInterpolatedSample;
  midSample: PanInterpolatedSample;
} {
  const startSample = samplePathAtKm(path, cum, uStart * totalKm).sample;
  const endSample = samplePathAtKm(path, cum, uEnd * totalKm).sample;
  const midSample = samplePathAtKm(path, cum, ((uStart + uEnd) * 0.5) * totalKm).sample;
  const polyline = panPathWorldPolyline(path.map((city) => city.id));
  const n = polyline.length;
  if (n < 2) {
    const only: [number, number, number] = polyline[0] ?? cityWorldPoint(path[0]);
    return { points: [only, only], startSample, endSample, midSample };
  }
  // Legs are exact slices of the one global polyline: shared corridors keep
  // byte-identical vertices no matter which drive is being played.
  const boundary = (k: number) => Math.round((k / 4) * (n - 1));
  const iStart = boundary(legIndex);
  const iEnd = Math.max(iStart + 1, boundary(legIndex + 1));
  const points = polyline.slice(iStart, iEnd + 1).map((p) => [p[0], p[1], p[2]] as [number, number, number]);
  return { points, startSample, endSample, midSample };
}

function makePanLeg(
  k: number,
  path: PanCity[],
  cum: number[],
  totalKm: number,
  planEnd: PanCity,
  alt: { from: PanCity; alt: PanCity } | null
): PanRouteSegmentDef {
  const uStart = k / 4;
  const uEnd = (k + 1) / 4;
  const { points, startSample, endSample, midSample } = legPoints(
    path,
    cum,
    totalKm,
    uStart,
    uEnd,
    k
  );
  const startCity = cityNearestKm(path, cum, uStart * totalKm);
  const endCity = cityNearestKm(path, cum, uEnd * totalKm);
  const w = midSample.biomeWeights;
  const roadClass = pickRoadClass(w);
  const realKm = Math.max(1, (uEnd - uStart) * totalKm);
  const styles = ['parclo', 'trumpet', 'directional_t', 'diamond'] as const;
  const isFinal = k === 3;
  const interchangeLabel = isFinal && alt
    ? `${planEnd.name} / ${alt.alt.name} Y-Interchange`
    : `${endCity.name} ${styles[k] === 'directional_t' ? 'Y-Interchange' : styles[k] === 'trumpet' ? 'Trumpet Flyover' : styles[k] === 'parclo' ? 'Parclo Flyover' : 'Diamond Flyover'}`;

  const signs: RoadSign[] = [];
  const nextRowKm = Math.max(4, Math.round((uEnd - uStart) * totalKm * 0.45));
  if (isFinal && alt) {
    signs.push({
      t: 0.2,
      shield: 'NH',
      title: `${planEnd.name} STRAIGHT`,
      subtitle: `Y-Interchange ahead · ${alt.alt.name} via right ramp`,
      bgHex: '#0b6b3a',
      destinations: [
        { arrow: '↑', place: planEnd.name, km: `${Math.round(realKm)} km` },
        { arrow: '↗', place: alt.alt.name, km: `${Math.max(4, Math.round(haversineKm(alt.from.lat, alt.from.lon, alt.alt.lat, alt.alt.lon)))} km` },
      ],
    });
  } else {
    signs.push({
      t: 0.22,
      shield: 'NH',
      title: `TO ${planEnd.name.toUpperCase()}`,
      subtitle: `${startCity.name} → ${endCity.name} · ${Math.round(realKm)} km leg`,
      bgHex: '#0b6b3a',
      destinations: [
        { arrow: '↑', place: endCity.name, km: `${nextRowKm} km` },
        { arrow: '↑', place: planEnd.name, km: `${Math.max(10, Math.round((1 - uEnd) * totalKm))} km` },
      ],
    });
  }
  signs.push({
    t: 0.78,
    shield: 'NH',
    title: isFinal ? `${planEnd.name} AHEAD` : `CONTINUE ${endCity.name.toUpperCase()}`,
    subtitle: isFinal ? `Arriving ${planEnd.name}, ${planEnd.state}` : `Next corridor waypoint · ${endCity.name}`,
    bgHex: '#0b6b3a',
  });

  const features: RoadFeature[] = [];
  if (w.plains + w.urban + w.aravalli_desert > 0.45) {
    features.push({
      id: `pan_dhaba_${k + 1}`,
      kind: 'dhaba',
      name: `${endCity.name} Highway Dhaba`,
      t: 0.4,
    });
    features.push({
      id: `pan_rest_${k + 1}`,
      kind: 'rest_stop',
      name: `${endCity.name} Wayside Stop`,
      t: 0.66,
    });
  }

  return {
    id: `pan_leg_${k + 1}`,
    name: `Leg ${k + 1}: ${startCity.name} → ${endCity.name}`,
    region: `${startCity.state} → ${endCity.state}`,
    roadClass,
    realKm: Number(realKm.toFixed(2)),
    speedLimitKmh: speedLimitFor(w, midSample.elevationM),
    width: midSample.roadWidthM,
    hasMedian: w.plains + w.urban > 0.5,
    elevated: false,
    flyoverCrossings: [
      {
        t: isFinal ? 0.56 : 0.5,
        label: interchangeLabel,
        angleDeg: isFinal && alt ? 78 : 90,
        width: 20,
        clearanceY: 9.2,
        interchangeStyle: styles[k],
      },
    ],
    yInterchange: k >= 1,
    gpsStart: [startSample.lat, startSample.lon],
    gpsEnd: [endSample.lat, endSample.lon],
    elevStartM: Math.round(startSample.elevationM),
    elevEndM: Math.round(endSample.elevationM),
    points,
    features,
    signs,
    nextOptions: [],
  };
}

function makeAltLeg(
  from: PanCity,
  alt: PanCity,
  mainEnd: PanCity
): PanRouteSegmentDef {
  const startSample = sampleFromCity(from);
  const endSample = sampleFromCity(alt);
  const points: [number, number, number][] = panEdgeWorldPoints(from.id, alt.id);
  const realKm = haversineKm(from.lat, from.lon, alt.lat, alt.lon) * 1.08;
  const w = alt.biome_weights;
  return {
    id: 'pan_leg_4_alt',
    name: `Leg 4 Alt: ${from.name} → ${alt.name}`,
    region: `${from.state} → ${alt.state} · Y-Interchange Ramp`,
    roadClass: pickRoadClass(w),
    realKm: Number(realKm.toFixed(2)),
    speedLimitKmh: speedLimitFor(w, alt.elevation_m),
    width: cityRoadWidth(alt),
    hasMedian: false,
    elevated: true,
    flyoverCrossings: [
      {
        t: 0.45,
        label: `${alt.name} Ramp Flyover`,
        angleDeg: 74,
        width: 18,
        clearanceY: 8.8,
        interchangeStyle: 'trumpet',
      },
    ],
    yInterchange: true,
    gpsStart: [startSample.lat, startSample.lon],
    gpsEnd: [endSample.lat, endSample.lon],
    elevStartM: from.elevation_m,
    elevEndM: alt.elevation_m,
    points,
    features: [
      {
        id: 'pan_alt_dhaba',
        kind: 'dhaba',
        name: `${alt.name} Ramp Dhaba`,
        t: 0.55,
      },
    ],
    signs: [
      {
        t: 0.24,
        shield: 'NH',
        title: `RAMP TO ${alt.name.toUpperCase()}`,
        subtitle: `Scenic Y-interchange diversion · ${Math.round(realKm)} km`,
        bgHex: '#0b6b3a',
        destinations: [{ arrow: '↗', place: alt.name, km: `${Math.round(realKm)} km` }],
      },
    ],
    nextOptions: [],
  };
}

function chooseAlternateEnd(path: PanCity[]): { from: PanCity; alt: PanCity } | null {
  if (path.length < 3) return null;
  const from = path[path.length - 2];
  const pathIds = new Set(path.map((c) => c.id));
  const candidates = (CITY_LINKS[from.id] ?? [])
    .map((id) => CITY_BY_ID.get(id))
    .filter((c): c is PanCity => Boolean(c && !pathIds.has(c.id)));
  if (candidates.length === 0) return null;
  const ranked = candidates
    .map((c) => ({ c, km: haversineKm(from.lat, from.lon, c.lat, c.lon) }))
    .sort((a, b) => a.km - b.km);
  const pick = ranked.find((r) => r.km >= 35 && r.km <= 220);
  return pick ? { from, alt: pick.c } : null;
}

function buildPanSegments(
  path: PanCity[],
  planEnd: PanCity,
  alternate: { from: PanCity; alt: PanCity } | null
): PanRouteSegmentDef[] {
  const n = path.length;
  if (n === 0) throw new Error('Cannot build Pan route segments from an empty city list');
  const cum = pathCumulativeKm(path);
  const totalKm = Math.max(1, cum[cum.length - 1]);
  const legs: PanRouteSegmentDef[] = [];
  for (let k = 0; k < 4; k++) {
    legs.push(makePanLeg(k, path, cum, totalKm, planEnd, alternate));
  }
  for (let k = 0; k < 3; k++) {
    legs[k].nextOptions = [
      {
        targetSegmentId: legs[k + 1].id,
        direction: 'straight',
        label: `Continue toward ${planEnd.name}`,
        recommended: true,
      },
    ];
  }
  if (alternate) {
    const altLeg = makeAltLeg(alternate.from, alternate.alt, planEnd);
    legs[2].nextOptions = [
      {
        targetSegmentId: legs[3].id,
        direction: 'straight',
        label: `Straight to ${planEnd.name}`,
        recommended: true,
      },
      {
        targetSegmentId: altLeg.id,
        direction: 'right',
        label: `Y-Ramp to ${alternate.alt.name}`,
      },
    ];
    legs[3].nextOptions = [
      {
        targetSegmentId: altLeg.id,
        direction: 'right',
        label: `Y-Ramp to ${alternate.alt.name}`,
        recommended: false,
      },
    ];
    legs.push(altLeg);
  }
  return legs;
}

export function computePanRouteSummary(
  startId: string,
  endId: string,
  targetMinutes: number = 7
): CustomPanRoutePlan {
  const start = getPanCityById(startId);
  const end = getPanCityById(endId);
  const path = getPanRouteCityPath(start, end);
  if (path.length === 0) throw new Error('Empty route between cities');
  let geodesicKm = 0;
  let roadKm = 0;
  let elevationGainM = 0;
  let peakElevationM = path[0].elevation_m;
  for (let i = 0; i < path.length; i++) {
    peakElevationM = Math.max(peakElevationM, path[i].elevation_m);
    if (i > 0) {
      const d = haversineKm(path[i - 1].lat, path[i - 1].lon, path[i].lat, path[i].lon);
      geodesicKm += d;
      roadKm += d * 1.08;
      const gain = path[i].elevation_m - path[i - 1].elevation_m;
      if (gain > 0) elevationGainM += gain;
    }
  }
  const isCanonicalGurugramKasauli = start.id === 'gurugram' && end.id === 'kasauli';
  const samples = [0, 0.25, 0.5, 0.75, 1].map((u) => interpolatePanRouteAtU(start, end, u));
  const alternate = chooseAlternateEnd(path);
  const segments = buildPanSegments(path, end, alternate);
  const plan: CustomPanRoutePlan = {
    start,
    end,
    isCanonicalGurugramKasauli,
    segments,
    roadKm: isCanonicalGurugramKasauli ? 397.5 : Number(roadKm.toFixed(2)),
    geodesicKm: Number(geodesicKm.toFixed(2)),
    peakElevationM: isCanonicalGurugramKasauli ? 1820 : peakElevationM,
    elevationGainM: isCanonicalGurugramKasauli ? 1335 : elevationGainM,
    targetMinutes,
    samples,
    corridorHeadline: path.map((c) => c.name).join(' → '),
  };
  if (alternate) {
    plan.alternateEnd = alternate.alt;
    plan.alternateFrom = alternate.from;
    plan.alternateRealKm = Number(
      (haversineKm(alternate.from.lat, alternate.from.lon, alternate.alt.lat, alternate.alt.lon) * 1.08).toFixed(2)
    );
  }
  return plan;
}

/** Fit an OSM route into the simulator's compressed world while retaining its road shape.
 * Travel distance uses the routing provider's metric distance. */
export function applyGeographicRoute(plan: CustomPanRoutePlan, route: GeographicRoute): CustomPanRoutePlan {
  if (route.source !== 'osrm' || route.points.length < 5 || !route.points.every(isGeoPoint) || !Number.isFinite(route.distanceM) || route.distanceM <= 0) return plan;
  // Fixed map anchor: every OSRM drive is fitted into the SAME world frame
  // (anchored on Delhi) instead of being re-centred on whichever city the
  // player departed from. A corridor therefore lives at one place on the map.
  const pace = route.distanceM * GEOGRAPHIC_WORLD_SCALE / (Math.max(1, plan.targetMinutes) * 60 * 75 * 0.48);
  const segments = plan.segments.slice(0, 4).map((seg, k) => {
    const start = Math.round(k * (route.points.length - 1) / 4);
    const end = Math.round((k + 1) * (route.points.length - 1) / 4);
    const pts = route.points.slice(start, end + 1);
    const height = (i: number) => pts[i].elevationM ?? lerp(plan.start.elevation_m, plan.end.elevation_m, (start + i) / (route.points.length - 1));
    // Same projection as the city graph and terrain: one immutable map.
    const points: [number, number, number][] = pts.map((p, i) =>
      panGeoToWorld(p.lat, p.lon, height(i))
    );
    return { ...seg, points, geoPoints: pts, gpsStart: [pts[0].lat, pts[0].lon] as [number, number],
      gpsEnd: [pts[pts.length - 1].lat, pts[pts.length - 1].lon] as [number, number],
      elevStartM: height(0), elevEndM: height(pts.length - 1),
      realKm: route.distanceM / 4000, simSpeedScale: pace,
      nextOptions: k < 3 ? seg.nextOptions.filter(o => o.targetSegmentId === `pan_leg_${k + 2}`) : [],
    };
  });
  const elevations = route.points.map(p => p.elevationM).filter((h): h is number => h != null && Number.isFinite(h));
  const gain = elevations.reduce((sum, h, i) => sum + (i ? Math.max(0, h - elevations[i - 1]) : 0), 0);
  return { ...plan, segments, isCanonicalGurugramKasauli: false, geographicSource: 'osrm',
    peakElevationM: elevations.length ? Math.round(Math.max(...elevations)) : plan.peakElevationM,
    elevationGainM: elevations.length ? Math.round(gain) : plan.elevationGainM,
    roadKm: Number((route.distanceM / 1000).toFixed(2)), alternateEnd: undefined, alternateFrom: undefined };
}

/**
 * Approximate inverse of the compressed world projection used by the pan-North
 * map: 1 degree longitude = 3000 world units, 1 degree latitude = 800 units
 * (north = -Z, east = +X), anchored on Delhi (77.0E, 30.0N).
 */
export function panWorldToApproxGeo(x: number, z: number): { lat: number; lon: number } {
  return {
    lat: PAN_WORLD_ANCHOR.lat - z / PAN_WORLD_UNITS_PER_DEG_LAT,
    lon: PAN_WORLD_ANCHOR.lon + x / PAN_WORLD_UNITS_PER_DEG_LON,
  };
}

/**
 * Continuous regional elevation surface (metres ASL) interpolated from the real
 * city coordinates and surveyed elevations. Inverse-square weighting keeps the
 * nearest city dominant while letting neighbouring ranges pull the field up or
 * down smoothly, so terrain around a route reflects actual North India
 * topography (Gangetic plain floor, Shivalik foothills, Himalayan massifs,
 * Aravalli cuestas) rather than only the road directly beneath the vehicle.
 */
export function panRegionalElevationM(x: number, z: number): number {
  const { lat, lon } = panWorldToApproxGeo(x, z);
  let weighted = 0;
  let total = 0;
  for (const city of PAN_NORTH_INDIA_CITIES) {
    const d = haversineKm(lat, lon, city.lat, city.lon);
    const w = 1 / (d * d + 36);
    weighted += city.elevation_m * w;
    total += w;
  }
  return total > 0 ? weighted / total : 0;
}

export interface PanRouteState {
  routeId: string;
  start: PanCity;
  end: PanCity;
  path: PanCity[];
  totalKm: number;
  distanceKm: number;
  remainingKm: number;
  progress: number;
  cityIndex: number;
  nextCity: PanCity | null;
  sample: PanInterpolatedSample;
  gradientPct: number;
}

export function formatPanRouteId(startId: string, endId: string): string {
  return `${startId}:${endId}`;
}

function parsePanRouteId(routeId: string): [string, string] {
  const trimmed = routeId.trim();
  const separator = trimmed.includes(':') ? ':' : trimmed.includes('->') ? '->' : null;
  if (!separator) {
    throw new Error(`Invalid Pan route id "${routeId}" (expected "start:end")`);
  }
  const [startId, endId] = trimmed.split(separator).map((part) => part.trim());
  if (!startId || !endId) {
    throw new Error(`Invalid Pan route id "${routeId}" (expected "start:end")`);
  }
  return [startId, endId];
}

/**
 * Unified route-state lookup used by HUD, physics, and environment code.
 * `distanceKm` is road distance along the selected corridor; the returned
 * sample is the exact biome/elevation/width state at that distance.
 */
export function getRouteStateAtDistance(routeId: string, distanceKm: number): PanRouteState {
  const [startId, endId] = parsePanRouteId(routeId);
  const start = getPanCityById(startId);
  const end = getPanCityById(endId);
  const { path, cum, totalKm: pathKm } = getPreparedPanPath(start, end);
  const totalKm = Math.max(0.001, pathKm * 1.08);
  const clampedKm = Math.max(0, Math.min(totalKm, distanceKm));
  const progress = clampedKm / totalKm;
  const sample = interpolatePanRouteAtU(start, end, progress);

  const gradeWindowKm = Math.min(0.35, Math.max(0.05, totalKm * 0.04));
  const behindKm = Math.max(0, clampedKm - gradeWindowKm);
  const aheadKm = Math.min(totalKm, clampedKm + gradeWindowKm);
  const elevBehind = interpolatePanRouteAtU(start, end, behindKm / totalKm).elevationM;
  const elevAhead = interpolatePanRouteAtU(start, end, aheadKm / totalKm).elevationM;
  const gradeSpanM = Math.max(1, (aheadKm - behindKm) * 1000);
  const gradientPct = ((elevAhead - elevBehind) / gradeSpanM) * 100;

  const geodesicTargetKm = clampedKm / 1.08;
  let cityIndex = 0;
  while (cityIndex < path.length - 2 && cum[cityIndex + 1] < geodesicTargetKm) {
    cityIndex++;
  }

  return {
    routeId: formatPanRouteId(start.id, end.id),
    start,
    end,
    path,
    totalKm: Number(totalKm.toFixed(2)),
    distanceKm: Number(clampedKm.toFixed(2)),
    remainingKm: Number((totalKm - clampedKm).toFixed(2)),
    progress,
    cityIndex,
    nextCity: cityIndex < path.length - 1 ? path[cityIndex + 1] : null,
    sample,
    gradientPct: Number(gradientPct.toFixed(2)),
  };
}

export interface PanRoutePreset {
  startId: string;
  endId: string;
  label: string;
  subtitle: string;
}

function routeSubtitle(startId: string, endId: string): string {
  return getPanRouteCityPath(startId, endId).map((city) => city.name).join(' → ');
}

export const PAN_NORTH_INDIA_PRESETS: PanRoutePreset[] = [
  {
    startId: 'gurugram',
    endId: 'kasauli',
    label: 'Gurugram → Kasauli · NH48 / NH44 / NH5',
    subtitle: routeSubtitle('gurugram', 'kasauli'),
  },
  {
    startId: 'gurugram',
    endId: 'shimla',
    label: 'Gurugram → Shimla · Himalayan climb',
    subtitle: routeSubtitle('gurugram', 'shimla'),
  },
  {
    startId: 'delhi',
    endId: 'manali',
    label: 'Delhi → Manali · Beas valley',
    subtitle: routeSubtitle('delhi', 'manali'),
  },
  {
    startId: 'delhi',
    endId: 'amritsar',
    label: 'Delhi → Amritsar · Grand Trunk Road',
    subtitle: routeSubtitle('delhi', 'amritsar'),
  },
  {
    startId: 'gurugram',
    endId: 'jaipur',
    label: 'Gurugram → Jaipur · Aravalli corridor',
    subtitle: routeSubtitle('gurugram', 'jaipur'),
  },
  {
    startId: 'delhi',
    endId: 'shimla',
    label: 'Delhi to Shimla Hills',
    subtitle: 'Delhi → Karnal → Chandigarh → Shimla',
  },
  {
    startId: 'chandigarh',
    endId: 'manali',
    label: 'Shivalik to High Himalaya',
    subtitle: 'Chandigarh → Shimla → Manali',
  },
  {
    startId: 'amritsar',
    endId: 'leh',
    label: 'Punjab to Ladakh',
    subtitle: 'Amritsar → Chandigarh → Shimla → Manali → Leh',
  },
  {
    startId: 'jaipur',
    endId: 'kasauli',
    label: 'Rajasthan to Hills',
    subtitle: 'Jaipur → Gurugram → Delhi → Karnal → Chandigarh → Kasauli',
  },
  {
    startId: 'rishikesh',
    endId: 'nainital',
    label: 'Garhwal to Kumaon',
    subtitle: 'Rishikesh → Nainital',
  },
  {
    startId: 'rishikesh',
    endId: 'mussoorie',
    label: 'Ganga to Mussoorie Ridge',
    subtitle: 'Rishikesh → Mussoorie',
  },
];
