import {
  formatPanRouteId,
  getPanCityById,
  getPanCityLinks,
  getPanRouteCityPath,
  getRouteStateAtDistance,
  PAN_NORTH_INDIA_CITIES,
  type PanCity,
} from '../world/panNorthIndiaRoute';

export interface LatLonPoint {
  lat: number;
  lon: number;
  elevationM?: number;
}

export interface IntegratedMapOptions {
  startId: string;
  endId: string;
  /** Optional routed geometry (OSRM) to draw instead of straight city hops. */
  roadPoints?: readonly LatLonPoint[];
  width?: number;
  height?: number;
}

export interface ElevationProfileBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  lowM: number;
  highM: number;
}

export interface IntegratedMapModel {
  svg: string;
  width: number;
  height: number;
  profile: ElevationProfileBox;
  cityIds: string[];
}

const MAP_PANEL = { x: 4, y: 4, w: 156, h: 142 };
const PROFILE_PANEL = { x: 168, y: 18, w: 148, h: 112 };
const PROFILE_SAMPLES = 41;

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function buildProjection(width: number, height: number) {
  const latMin = Math.min(...PAN_NORTH_INDIA_CITIES.map((c) => c.lat)) - 0.4;
  const latMax = Math.max(...PAN_NORTH_INDIA_CITIES.map((c) => c.lat)) + 0.4;
  const lonMin = Math.min(...PAN_NORTH_INDIA_CITIES.map((c) => c.lon)) - 0.4;
  const lonMax = Math.max(...PAN_NORTH_INDIA_CITIES.map((c) => c.lon)) + 0.4;
  const meanLatRad = (((latMin + latMax) * 0.5) * Math.PI) / 180;
  const lonScale = Math.max(0.2, Math.cos(meanLatRad));
  const spanLon = (lonMax - lonMin) * lonScale;
  const spanLat = latMax - latMin;
  const availW = MAP_PANEL.w - 16;
  const availH = MAP_PANEL.h - 12;
  const scale = Math.min(availW / Math.max(0.01, spanLon), availH / Math.max(0.01, spanLat));
  const offsetX = MAP_PANEL.x + 8 + (availW - spanLon * scale) * 0.5;
  const offsetY = MAP_PANEL.y + 6 + (availH - spanLat * scale) * 0.5;
  const project = (lat: number, lon: number): { x: number; y: number } => ({
    x: offsetX + (lon - lonMin) * lonScale * scale,
    y: offsetY + (latMax - lat) * scale,
  });
  return { project, width, height };
}

function profileElevations(options: IntegratedMapOptions): number[] {
  const routeId = formatPanRouteId(options.startId, options.endId);
  const totalKm = getRouteStateAtDistance(routeId, 0).totalKm;
  const out: number[] = [];
  for (let i = 0; i < PROFILE_SAMPLES; i++) {
    const u = i / (PROFILE_SAMPLES - 1);
    const routed = options.roadPoints;
    if (routed && routed.length > 1) {
      const pt = routed[Math.round(u * (routed.length - 1))];
      if (pt.elevationM != null && Number.isFinite(pt.elevationM)) {
        out.push(pt.elevationM);
        continue;
      }
    }
    out.push(getRouteStateAtDistance(routeId, totalKm * u).sample.elevationM);
  }
  return out;
}

export function projectElevationToProfile(
  profile: ElevationProfileBox,
  u: number,
  elevationM: number
): { x: number; y: number } {
  const uc = Math.max(0, Math.min(1, u));
  const span = Math.max(1, profile.highM - profile.lowM);
  const ec = Math.max(profile.lowM, Math.min(profile.highM, elevationM));
  return {
    x: profile.x0 + (profile.x1 - profile.x0) * uc,
    y: profile.y1 - ((ec - profile.lowM) / span) * (profile.y1 - profile.y0),
  };
}

/**
 * Renders the complete North India highway network as one integrated map:
 * every city and corridor is always drawn, the selected route is highlighted,
 * and the elevation profile of that route sits alongside. City dots expose
 * `data-city-id` so the HUD can make the whole map clickable.
 */
export function buildIntegratedRouteMap(options: IntegratedMapOptions): IntegratedMapModel {
  const width = options.width ?? 320;
  const height = options.height ?? 150;
  const { project } = buildProjection(width, height);

  const path = getPanRouteCityPath(options.startId, options.endId);
  const onRoute = new Set(path.map((c) => c.id));
  const edges = getPanCityLinks();

  const edgeMarkup = edges
    .map(([a, b]) => {
      const pa = project(getPanCityById(a).lat, getPanCityById(a).lon);
      const pb = project(getPanCityById(b).lat, getPanCityById(b).lon);
      return `<line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="#334155" stroke-width="1" />`;
    })
    .join('');

  const routeLatLons: LatLonPoint[] =
    options.roadPoints && options.roadPoints.length >= 2
      ? options.roadPoints.map((p) => ({ lat: p.lat, lon: p.lon }))
      : path.map((c) => ({ lat: c.lat, lon: c.lon }));
  const routePoints = routeLatLons.map((p) => project(p.lat, p.lon));
  const routeMarkup = `<polyline points="${routePoints
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ')}" fill="none" stroke="#38bdf8" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />`;

  const cityMarkup = PAN_NORTH_INDIA_CITIES.map((city: PanCity) => {
    const p = project(city.lat, city.lon);
    const isStart = city.id === options.startId;
    const isEnd = city.id === options.endId;
    const selected = isStart || isEnd;
    const onSelectedPath = onRoute.has(city.id);
    const fill = isStart ? '#fbbf24' : isEnd ? '#4ade80' : onSelectedPath ? '#38bdf8' : '#64748b';
    const r = selected ? 3.1 : onSelectedPath ? 2.5 : 2.0;
    const label = selected
      ? `<text x="${(p.x + 4).toFixed(1)}" y="${(p.y - 3).toFixed(1)}" font-size="6.4" font-weight="800" fill="#f8fafc" stroke="#0b1220" stroke-width="2" paint-order="stroke">${escapeXml(city.name)}</text>`
      : onSelectedPath
        ? `<text x="${(p.x + 3).toFixed(1)}" y="${(p.y - 2.4).toFixed(1)}" font-size="4.6" font-weight="700" fill="#7dd3fc" stroke="#0b1220" stroke-width="1.6" paint-order="stroke">${escapeXml(city.name)}</text>`
        : '';
    return `<g class="pan-map-city" data-city-id="${city.id}" style="cursor:pointer">
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6" fill="transparent" />
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${fill}" stroke="#0b1220" stroke-width="0.7" />
      ${label}
    </g>`;
  }).join('');

  const profile: ElevationProfileBox = {
    x0: PROFILE_PANEL.x + 6,
    x1: PROFILE_PANEL.x + PROFILE_PANEL.w - 6,
    y0: PROFILE_PANEL.y + 12,
    y1: PROFILE_PANEL.y + PROFILE_PANEL.h - 18,
    lowM: Number.POSITIVE_INFINITY,
    highM: Number.NEGATIVE_INFINITY,
  };
  const elevations = profileElevations(options);
  profile.lowM = Math.min(...elevations);
  profile.highM = Math.max(...elevations);

  const profilePts = elevations.map((e, i) => {
    const p = projectElevationToProfile(profile, i / (PROFILE_SAMPLES - 1), e);
    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  });
  const areaPts = `${profile.x0.toFixed(1)},${profile.y1.toFixed(1)} ${profilePts.join(' ')} ${profile.x1.toFixed(1)},${profile.y1.toFixed(1)}`;

  const profileMarkup = `
    <rect x="${PROFILE_PANEL.x}" y="${PROFILE_PANEL.y}" width="${PROFILE_PANEL.w}" height="${PROFILE_PANEL.h}" rx="7" fill="#0b1622" stroke="#1e3a4d" />
    <text x="${PROFILE_PANEL.x + 7}" y="${PROFILE_PANEL.y + 11}" font-size="7" font-weight="800" fill="#94a3b8">ELEVATION PROFILE</text>
    <polygon points="${areaPts}" fill="rgba(74, 222, 128, 0.13)" />
    <polyline points="${profilePts.join(' ')}" fill="none" stroke="#4ade80" stroke-width="1.8" />
    <line x1="${profile.x0}" y1="${profile.y1}" x2="${profile.x1}" y2="${profile.y1}" stroke="#334155" stroke-width="1" />
    <text x="${profile.x0}" y="${profile.y1 + 9}" font-size="6.4" fill="#94a3b8">${Math.round(profile.lowM)} m</text>
    <text x="${profile.x1}" y="${profile.y1 + 9}" text-anchor="end" font-size="6.4" fill="#94a3b8">${Math.round(profile.highM)} m</text>
    <circle id="pan-profile-marker" r="3.4" fill="#fbbf24" stroke="#0b1220" stroke-width="1" />
  `;

  const svg = `
    <rect width="${width}" height="${height}" rx="8" fill="#101f2d" />
    <rect x="${MAP_PANEL.x}" y="${MAP_PANEL.y}" width="${MAP_PANEL.w}" height="${MAP_PANEL.h}" rx="7" fill="#0b1622" stroke="#1e3a4d" />
    <text x="${MAP_PANEL.x + 7}" y="${MAP_PANEL.y + 11}" font-size="7" font-weight="800" fill="#94a3b8">NORTH INDIA · ONE NETWORK</text>
    <text x="${MAP_PANEL.x + MAP_PANEL.w - 8}" y="${MAP_PANEL.y + 11}" text-anchor="end" font-size="7" font-weight="800" fill="#38bdf8">N</text>
    <text x="${MAP_PANEL.x + 7}" y="${MAP_PANEL.y + 20}" font-size="5.6" fill="#64748b">${PAN_NORTH_INDIA_CITIES.length} cities · ${edges.length} highway links</text>
    ${edgeMarkup}
    ${routeMarkup}
    ${cityMarkup}
    ${profileMarkup}
    <text x="${MAP_PANEL.x + 7}" y="${height - 4}" font-size="6.2" fill="#64748b">● origin ● destination · click city: destination · shift-click: origin</text>
  `;

  return {
    svg,
    width,
    height,
    profile,
    cityIds: PAN_NORTH_INDIA_CITIES.map((c) => c.id),
  };
}
